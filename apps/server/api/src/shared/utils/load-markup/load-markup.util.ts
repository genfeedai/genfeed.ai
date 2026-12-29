import type * as Cheerio from 'cheerio';

// Keep the parser and its network dependencies out of the API startup path.
// Node caches the module after the first synchronous HTML or XML parse.
export const loadMarkup: typeof Cheerio.load = (...args) => {
  const { load } = require('cheerio') as typeof Cheerio;
  return load(...args);
};
