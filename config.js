const fs = require('fs');
const path = require('path');
const defaults = require('./defaults');

function configure (runtimeConf) {
  // The default .trc is optional, but a config file the user named must exist and parse
  let explicit = Boolean(runtimeConf.trc);
  let configPath = path.resolve(process.cwd(), runtimeConf.trc || defaults.trc);
  let trc = {};
  try {
    trc = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    if (explicit) {
      let reason = err.code === 'ENOENT' ? 'file not found' : err.message;
      throw new Error(`Could not load config file "${configPath}": ${reason}`);
    }
  }

  if (trc.ignore) { trc.ignore = trc.ignore.map(p => path.join(process.cwd(), p)); }

  return Object.assign({}, defaults, trc, runtimeConf);
}

module.exports = configure;
