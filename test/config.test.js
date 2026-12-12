const path = require('path');
const configure = require('../config');

test('Specifying a .trc file', () => {
  let conf = configure({ minChars: 500, trc: 'test/test.trc' });
  expect(conf.threshold).toEqual(99.27);
  expect(conf.minChars).toEqual(500);
  expect(conf.minLines).toEqual(4);
});

test('Specifying runtime config without .trc file', () => {
  let conf = configure({ threshold: 66, logLevel: 'ERROR' });
  expect(conf.threshold).toEqual(66);
  expect(conf.logLevel).toEqual('ERROR');
  expect(conf.minLines).toEqual(4);
});

test('Specifying an absolute path to a .trc file', () => {
  let conf = configure({ trc: path.resolve('test/test.trc') });
  expect(conf.threshold).toEqual(99.27);
});

test('Specifying a .trc file that does not exist', () => {
  expect(() => configure({ trc: 'test/missing.trc' })).toThrow('file not found');
});

test('Specifying a .trc file that is not valid JSON', () => {
  expect(() => configure({ trc: 'test/mocks/css/foo.css' })).toThrow('Could not load config file');
});
