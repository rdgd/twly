<table>
<tr>
<td>
<img width="150" src="https://github.com/rdgd/twly/raw/master/assets/towel.png" alt="You're a towel" />
</td>
<td><a href="https://nodei.co/npm/twly/"><img src="https://nodei.co/npm/twly.png"></a></td>

</tr>
</table>
<td>

# twly?

<b>twly</b> (pronounced "towel-E") is a static analysis tool which can help you keep your code DRY (Don't Repeat Yourself) by letting you know where you have copy and pasted entire files or portions of them. Run twly on a directory, and twly will magically generate a report for you indicating what has been repeated and in which files. twly is language agnostic and can be used on any text document.
</td>

# Installation

`npm install -g twly` or to include in some project `npm install twly --save-dev`

# Configuration
twly has some default configuration, which translates into following configuration JSON object

```
  {
    "threshold": 95,
    "ignore": ["node_modules/**/*.*", "bower_components/**/*.*", ".git/**/*.*"],
    "minLines": 4,
    "minChars": 100,
    "gitignore": true
  }
```

By default twly skips files that git ignores, using git's own rules, so nested `.gitignore` files count. To analyze them anyway, set `"gitignore": false` in `.trc` or pass `--no-gitignore`. Outside a git repository this does nothing.

twly reads the config file `.trc`. This file should contain a JSON object. For example, below is an example `.trc` file if you wanted to do the following:
* Ignore the specific files foo.txt and bar.txt as well as all of the content in your node_modules directory
* Exit with a status code of 1 (failure) if under 89.5 percent of files are unique
* Only match blocks of code that have are at least 7 lines large with a minimum of 200 characters

```
  {
    "threshold": 89.5,
    "ignore": ["foo.txt", "bar.txt", "node_modules/**"],
    "minLines": 7,
    "minChars": 200
  }
```

To analyze groups of files separately, for example CSS and JavaScript, list them as `targets`. Each entry is a glob or an object with `files` and optional `threshold`, `minLines`, `minChars` and `ignore` overrides. Each target gets its own report, and twly exits with status 1 if any target fails its threshold:

```
  {
    "targets": [
      { "files": "**/*.css", "threshold": 90 },
      "**/*.js"
    ]
  }
```

On the command line, repeat `--target`: `twly --target '**/*.css' --target '**/*.js'`. Files passed directly, as below or with `-f`, are analyzed as one group and `targets` in `.trc` is ignored.

# Usage

You can use twly by simply running the command `twly`. This will analyze all the files and recurse into subdirectories in your current working directory by default. You can also pass twly a glob pattern... If for example you wanted all javascript files in your current directory and all subdirectories: `twly '**/*.js'`. This will analyze all CSS files in your current working directory `twly '*.css'`.

For a list of available CLI arguments run command `twly --help`.

See the [node-glob](https://github.com/isaacs/node-glob) project for options on how to specify files.

# Docker Image

A Dockerfile is provided. It can be be used like so:

```
twly> docker build -t twly .
app> docker run --rm -t -v "$(pwd):/code" -w /code twly
```
