#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const chalk = require('chalk');
const { glob, escape } = require('glob');
const path = require('path');
const { spawnSync } = require('child_process');
const binaries = require('binary-extensions');

const constants = require('./constants');
const Message = require('./message');
const Report = require('./report.js');
const defaults = require('./defaults');
const isCli = require.main === module;
const cli = isCli ? require('commander') : null;

isCli && initCli();

function initCli () {
  cli
    .version(require('./package.json').version)
    .option('-b, --boring', 'Don\'t show TWLY picture on run')
    .option('-c, --chars [integer]', 'Minimum number of characters a block must have to be compared')
    .option('-f, --files [glob]', 'Files you would like to analyze (default: "**/*.*")')
    .option('-l, --lines [integer]', 'Minimum number of lines a block must have to be compared')
    .option('-t, --trc [string]', 'Path to TWLY config file')
    .option('-T, --threshold [integer or floating point]', 'Specify the point at which you would like Towelie to fail')
    .option('--no-gitignore', 'Also analyze files ignored by git')
    .option('--target <glob>', 'Analyze a glob as a separate target with its own report; repeat for more targets', (glob, targets) => (targets || []).concat(glob))
    .parse(process.argv);
  // -t used to set the threshold; catch old usage instead of silently treating the number as a config path
  if (typeof cli.trc === 'string' && /^\d+(\.\d+)?$/.test(cli.trc)) {
    console.error(chalk.red(`-t/--trc takes a path to a config file, not a number. To set the threshold, use -T ${cli.trc}`));
    process.exitCode = 1;
    return;
  }
  let runtimeConf = {};
  // Positional arguments are globs or, when the shell expanded an unquoted glob, a list of files
  if (cli.args.length) {
    runtimeConf.files = cli.args;
  } else if (cli.files) {
    runtimeConf.files = cli.files;
  }
  if (cli.target) { runtimeConf.targets = cli.target; }

  if (!cli.boring) { console.log(chalk.green(require('./assets/towelie'))); }
  // CLI arguments take precedence over config file, since they are "closer" to runtime
  if (cli.threshold) { runtimeConf.threshold = Number(cli.threshold); }
  if (cli.lines) { runtimeConf.minLines = Number(cli.lines); }
  if (cli.chars) { runtimeConf.minChars = Number(cli.chars); }
  if (cli.gitignore === false) { runtimeConf.gitignore = false; }
  if (cli.trc) { runtimeConf.trc = cli.trc; }

  run(runtimeConf).catch(err => {
    console.error(chalk.red(err.message));
    process.exitCode = 1;
  });
}

// Resolves with a Report, or with an array of Reports (one per target) when targets are configured.
// Files passed at runtime take precedence over targets from the config file.
function run (runtimeConf = {}) {
  let config;
  try {
    config = (require('./config'))(runtimeConf);
  } catch (err) {
    return Promise.reject(err);
  }
  const targets = runtimeConf.targets || (runtimeConf.files === undefined && config.targets);
  if (!targets) { return runTarget(config); }

  let targetConfigs;
  try {
    targetConfigs = [].concat(targets).map(t => makeTargetConfig(config, t));
  } catch (err) {
    return Promise.reject(err);
  }
  const reports = [];
  return targetConfigs.reduce((prev, targetConfig) => prev.then(() => {
    if (config.logLevel === 'REPORT') { console.log(chalk.bold.underline(`Target: ${[].concat(targetConfig.files).join(', ')}`)); }
    return runTarget(targetConfig).then(r => { reports.push(r); });
  }), Promise.resolve()).then(() => {
    if (config.logLevel === 'REPORT') {
      const failed = reports.filter(r => !r.pass).length;
      const summary = `${failed} of ${reports.length} targets failed their threshold`;
      console.log(failed ? chalk.bgRed(summary) : chalk.bgGreen(summary));
    }
    return reports;
  });
}

function makeTargetConfig (config, target) {
  const settings = typeof target === 'string' ? { files: target } : target;
  if (!settings || typeof settings !== 'object' || !settings.files) {
    throw new Error('Each entry in "targets" must be a glob or an object with a "files" glob');
  }
  const targetConfig = Object.assign({}, config, settings, { targets: undefined });
  if (settings.ignore) { targetConfig.ignore = settings.ignore.map(p => path.join(process.cwd(), p)); }
  return targetConfig;
}

// Each target goes through 3 stages: (1) read files, (2) compare their contents, and (3) report TWLY's findings.
function runTarget (config) {
  const state = require('./state')();
  return read(config.files, config, state)
    .then(docs => compare(docs, config, state))
    .then(messages => report(messages, config, state));
}

function read (pathsToRead, config, state) {
  // Escape names of files that exist, so characters like [ ] in a shell-expanded filename aren't read as glob syntax
  const patterns = [].concat(pathsToRead).map(p => {
    const abs = path.resolve(process.cwd(), p);
    return fs.existsSync(abs) ? escape(abs) : abs;
  });
  return glob(patterns, { ignore: config.ignore, nodir: config.nodir })
    .then(paths => config.gitignore ? removeGitIgnored(paths) : paths)
    .then(paths => readFiles(paths.sort()))
    .then(docs => {
      docs.forEach(doc => {
        state.totalFiles++;
        state.totalLines += numLines(doc.content);
      });
      return docs;
    });
}

// Let git decide what is ignored, so nested .gitignore files, .git/info/exclude and global excludes all apply.
// Outside a git repository, or without git installed, nothing is filtered.
function removeGitIgnored (filePaths) {
  const run = (args, input) => spawnSync('git', args, { cwd: process.cwd(), input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  const top = run(['rev-parse', '--show-toplevel']);
  if (top.error || top.status !== 0) { return filePaths; }
  const repoRoot = fs.realpathSync(top.stdout.trim());
  const inRepo = filePaths.filter(p => !path.relative(repoRoot, fs.realpathSync(p)).startsWith('..'));
  if (!inRepo.length) { return filePaths; }
  // check-ignore exits 0 when something is ignored and 1 when nothing is
  const checked = run(['check-ignore', '--stdin', '-z'], inRepo.join('\0'));
  if (checked.error || (checked.status !== 0 && checked.status !== 1)) { return filePaths; }
  const ignored = new Set(checked.stdout.split('\0').filter(Boolean));
  return filePaths.filter(p => !ignored.has(p));
}

// Reading every file at once runs out of file descriptors on large codebases, so keep a fixed number in flight
function readFiles (filePaths, maxOpen = 64) {
  const docs = new Array(filePaths.length);
  let next = 0;
  const worker = () => {
    if (next >= filePaths.length) { return Promise.resolve(); }
    const i = next++;
    return fs.promises.readFile(filePaths[i]).then(
      data => { docs[i] = { content: data.toString(), filePath: filePaths[i] }; return worker(); },
      err => { throw new Error(`Error reading file "${filePaths[i]}": ${err.message}`); }
    );
  };
  const workers = Array.from({ length: Math.min(maxOpen, filePaths.length) }, worker);
  return Promise.all(workers).then(() => docs);
}

function compare (docs, config, state) {
  let messages = [];
  let fullDocHashes = new Map();
  let allBlockHashes = new Map();

  for (let i = 0; i < docs.length; i++) {
    let docHash = hashString(minify(docs[i].content));
    /*
      We check if the hash of ALL of the minified content in current document already exists in our array of hashes
      If it does, that means we have a duplicate of an entire document, so we check to see if there is a message with
      that hash as a reference, and if there is then we add the docpath to the message... otherwise just add message
    */
    let fullDocMatched = fullDocHashes.has(docHash);
    if (!fullDocMatched) {
      fullDocHashes.set(docHash, { docInd: i });
    } else {
      let existingMsgInd = fullDocHashes.get(docHash).msgInd;
      let previouslyMatched = existingMsgInd > -1;
      if (previouslyMatched) {
        let msg = messages[existingMsgInd];
        (!msg.docs.includes(docs[i].filePath)) && msg.docs.push(docs[i].filePath);
      } else {
        // msgInd is a way to point to a "message" related to a hash, which is faster than iterating over all messages looking for a hash
        fullDocHashes.get(docHash).msgInd = messages.length;
        messages.push(new Message([docs[i].filePath, docs[fullDocHashes.get(docHash).docInd].filePath], constants.IDENTICAL_FILE, docHash));
      }
      state.dupedLines += numLines(docs[i].content);
      state.numFileDupes++;
      continue;
    }
    // If the file being examined is not a text file, we want to evaluate only it's full signature
    if (!isTextFile(docs[i].filePath)) { continue; }

    let blocks = makeBlockArray(docs[i].content);
    let minifiedBlocks = minifyBlocks(blocks);
    // We iterate over the current document's minified blocks
    for (let b = 0; b < minifiedBlocks.length; b++) {
      if (!meetsSizeCriteria(blocks[b], (config.minLines - 1), config.minChars)) { continue; }
      // First we must check if this block is even worth checking, as we have config params which set some criteria for the content size
      let blockHash = hashString(minifiedBlocks[b]);
      let blockMatched = allBlockHashes.has(blockHash);
      let currentDocInd = fullDocHashes.get(docHash).docInd;
      if (!blockMatched) {
        allBlockHashes.set(blockHash, { docIndexes: [currentDocInd] });
      } else {
        let block = blocks[b];
        state.dupedLines += numLines(block);
        state.numBlockDupes++;

        let docIndexes = allBlockHashes.get(blockHash).docIndexes;
        let currentDoc = docs[i].filePath;
        let matchedDocs = docIndexes.map(di => docs[di]);
        let matchedDocFilePaths = matchedDocs.map(di => di.filePath);
        let isIntraFileDupe = matchedDocs.includes(docs[i]);

        if (!isIntraFileDupe) {
          docIndexes.push(fullDocHashes.get(docHash).docInd);
        } else { // TODO: Add count for number of times repeated in the same file
          state.numBlockDupesInFile++;
          let di = intraFileDupeInd(currentDoc, messages);
          if (di === -1) {
            messages.push(new Message([currentDoc], constants.INTRA_FILE_DUPLICATE, blockHash, block));
          } else {
            messages[di].content.push(block);
          }
          continue;
        }

        let dupeBlockMsgIndexes = interFileDupeMsgIndexesByHash(blockHash, messages);
        let dupeFileMsgInd = messageIndexByFiles(matchedDocFilePaths, messages);

        let firstTimeBlockHasMatched = dupeBlockMsgIndexes.length === 0;
        let firstTimeFilesHaveMatchingBlock = dupeFileMsgInd === -1;

        if (firstTimeBlockHasMatched) {
          messages.push(new Message(matchedDocFilePaths.concat(currentDoc), constants.INTER_FILE_DUPLICATE, blockHash, block));
        } else {
          dupeBlockMsgIndexes.forEach((i) => {
            let alreadyReportedByCurrentFile = messages[i].docs.includes(currentDoc);
            if (!alreadyReportedByCurrentFile) {
              messages[i].docs.push(currentDoc);
            }
          });
        }
      }
    }
  }

  addIdenticalFilesToBlockMessages(messages);
  return combineMessages(messages);
}

function report (messages, config, state) {
  state.numFileDupes = state.numFileDupes === 0 ? state.numFileDupes : (state.numFileDupes + 1);
  let r = new Report(state, messages, config.threshold);

  config.logLevel === 'REPORT' && r.log(config.exitOnFailure);
  return r;
}

// Utility functions used throughout the above code ^^^

// Files identical to an earlier file skip block matching, so list them wherever their twin shares a block with other files
function addIdenticalFilesToBlockMessages (messages) {
  messages.filter(m => m.type === constants.IDENTICAL_FILE).forEach(identical => {
    messages.filter(m => m.type === constants.INTER_FILE_DUPLICATE && m.docs.some(d => identical.docs.includes(d)))
      .forEach(m => identical.docs.forEach(d => { if (!m.docs.includes(d)) { m.docs.push(d); } }));
  });
}
function combineMessages (messages) {
  let combinedMessages = [];
  messages.forEach((m) => {
    let matchedInd = -1;
    for (var i = 0; i < combinedMessages.length; i++) {
      let c = combinedMessages[i];
      let sameFiles = c.docs.length === m.docs.length && c.docs.every(d => m.docs.includes(d));
      if (c.type !== constants.INTRA_FILE_DUPLICATE && c.type === m.type && sameFiles) {
        matchedInd = i; break;
      }
    }
    if (matchedInd !== -1) {
      combinedMessages[matchedInd].content.push(m.content);
    } else {
      combinedMessages.push(m);
    }
  });
  return combinedMessages;
}

function intraFileDupeInd (file1, msgs) {
  let dupeInd = -1;
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].type === constants.INTRA_FILE_DUPLICATE && msgs[i].docs.includes(file1)) {
      dupeInd = i;
      break;
    }
  }
  return dupeInd;
}

function interFileDupeMsgIndexesByHash (hash, msgs) {
  let dupeInd = [];
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].hashes && msgs[i].hashes.includes(hash) && msgs[i].type === constants.INTER_FILE_DUPLICATE) {
      dupeInd.push(i);
    }
  }

  return dupeInd;
}

function messageIndexByFiles (files, msgs) {
  let ind = -1;

  for (let m = 0; m < msgs.length; m++) {
    let hasAllFiles = msgs[m].docs.length === files.length && files.every((file) => msgs[m].docs.includes(file));
    if (hasAllFiles) {
      ind = m;
      break;
    }
  }

  return ind;
}

function hasMoreNewlinesThan (p, n, eq) {
  let matches = p.match(/\n/g);
  return eq ? (matches && matches.length + 1 >= n) : (matches && matches.length + 1 > n);
}

function numLines (s) {
  let matches = s.match(/\n/g);
  return matches ? matches.length + 1 : 0;
}

function meetsSizeCriteria (p, minLines, minChars) {
  return hasMoreNewlinesThan(p, minLines, true) && p.length > minChars;
}

function hashString (s) {
  return crypto.createHash('md5').update(s).digest('hex');
}

function makeBlockArray (s) {
  return removeEmpty(s.split('\n\n'));
}

function minifyBlocks (arr) {
  return removeEmpty(arr).map(minify);
}

function removeEmpty (arr) {
  return arr.filter(function (arr) { return arr !== ''; });
}

function minify (s) {
  return s.replace(/(\n|\s|\t)/g, '');
}

function isTextFile (filePath) {
  return !binaries.includes(filePath.split('.').pop());
}

module.exports = run;
