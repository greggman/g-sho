/**
 * End-to-end search tests against the real built data in dist/data.
 * Skipped when the data hasn't been built (npm run download && npm run build:data).
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {before, describe, test} from 'node:test';
import {Dict} from '../src/client/dict.ts';
import {headword} from '../src/client/forms.ts';
import {search} from '../src/client/search.ts';

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'dist', 'data');
const haveData = fs.existsSync(path.join(DATA_DIR, 'meta.json'));

describe('search', {skip: !haveData && 'data not built'}, () => {
  let dict: Dict;
  before(async () => {
    dict = await Dict.open(async p =>
      JSON.parse(await fs.promises.readFile(path.join(DATA_DIR, p), 'utf8')),
    );
  });

  const firstWord = async (q: string) => {
    const r = await search(dict, q);
    assert.ok(r.words.length > 0, `no results for ${q}`);
    const e = r.words[0].entry;
    return {r, e, text: headword(e).text};
  };

  test('kanji word', async () => {
    assert.equal((await firstWord('食べる')).text, '食べる');
  });

  test('kana word finds the kanji entry', async () => {
    assert.equal((await firstWord('たべる')).text, '食べる');
  });

  test('main spelling before an alternative spelling', async () => {
    // 書 is also an alternative spelling of 文 (ふみ), a common word.
    const {e} = await firstWord('書');
    assert.equal(e.k?.[0].t, '書');
  });

  test('more frequent words first', async () => {
    const first = async (q: string) => {
      const {e} = await firstWord(q);
      return headword(e).text;
    };
    // All four かみ are "common"; frequency ranks 紙, 神, 髪 above 加味 and 上.
    assert.ok(['紙', '神', '髪'].includes(await first('かみ')));
    assert.equal(await first('いく'), '行く'); // not 幾
    assert.equal(await first('みる'), '見る'); // not 看る
    assert.equal(await first('go'), '行く'); // not 碁
    assert.equal(await first('かえる'), '帰る'); // not 替える
    assert.ok(['橋', '箸'].includes(await first('はし'))); // not 端
    const book = await search(dict, 'book');
    assert.ok(
      book.words.slice(0, 2).some(w => headword(w.entry).text === '本'),
    );
  });

  test('katakana', async () => {
    assert.equal((await firstWord('ラーメン')).text, 'ラーメン');
  });

  test('romaji', async () => {
    const {r, text} = await firstWord('taberu');
    assert.equal(text, '食べる');
    assert.equal(r.kana, 'たべる');
  });

  test('English', async () => {
    const {e} = await firstWord('eat');
    assert.ok(e.s.some(s => s.g.includes('to eat')));
  });

  test('English phrase', async () => {
    const {text} = await firstWord('ice cream');
    assert.equal(text, 'アイスクリーム');
  });

  test('inflected word', async () => {
    const {r, text} = await firstWord('食べました');
    assert.equal(text, '食べる');
    assert.deepEqual(r.words[0].inflection?.reasons, ['past', 'polite']);
  });

  test('prefix matches follow exact ones', async () => {
    const r = await search(dict, 'たべ');
    const texts = r.words.map(w => headword(w.entry).text);
    assert.ok(texts.includes('食べる'));
    assert.ok(texts.includes('食べ物'));
  });

  test('sentence is split into words', async () => {
    const r = await search(dict, '私は日本語を勉強しています。');
    assert.deepEqual(
      r.tokens?.map(t => t.text),
      ['私', 'は', '日本語', 'を', '勉強しています', '。'],
    );
    assert.equal(r.tokens?.[4].base, '勉強');
  });

  test('every word of a sentence has matches', async () => {
    const r = await search(dict, '私は日本語を勉強しています。');
    const heads = r.sentence?.map(w => headword(w.matches[0].entry).text);
    // は and を are the particles, not 歯 (tooth) or 葉 (leaf).
    assert.deepEqual(heads, ['私', 'は', '日本語', 'を', '勉強']);
    assert.deepEqual(r.sentence?.[4].matches[0].inflection?.reasons, [
      'polite',
      'progressive',
      'suru verb',
    ]);
  });

  test('stroke order matches the stroke count', async () => {
    for (const k of '食日書語学犬猫木一鬱') {
      const [info, strokes] = await Promise.all([
        dict.kanji(k),
        dict.strokes(k),
      ]);
      assert.equal(strokes?.length, info?.s, k);
      assert.match(strokes![0], /^M/);
    }
  });

  test('kanji info', async () => {
    const k = await dict.kanji('食');
    assert.equal(k?.s, 9);
    assert.ok(k?.m.includes('eat'));
  });

  test('a word shows as the spelling searched for', async () => {
    const r = await search(dict, '登る');
    assert.equal(headword(r.words[0].entry).text, '登る'); // not 上る
    const inflected = await search(dict, '登った');
    assert.equal(headword(inflected.words[0].entry).text, '登る');
  });

  test('a bare stem finds its verb (煎り → 煎る), before compounds', async () => {
    const r = await search(dict, '煎り');
    const first = r.words[0];
    assert.equal(headword(first.entry).text, '煎る'); // not its main spelling, 炒る
    assert.deepEqual(first.inflection?.reasons, ['masu stem']);
  });

  test('an exact entry comes before a stem guess', async () => {
    assert.equal((await firstWord('見')).text, '見');
  });

  test('a stem inside a phrase is one word', async () => {
    const r = await search(dict, '黒煎り');
    assert.deepEqual(
      r.tokens?.map(t => t.text),
      ['黒', '煎り'],
    );
    assert.equal(r.tokens?.[1].base, '煎る');
  });

  test('words have more example sentences', async () => {
    const neko = (await firstWord('猫')).e;
    assert.ok((neko.mx ?? 0) >= 5);
    const more = await dict.moreExamples(neko.id);
    assert.ok(more && more.length >= 5);
    assert.ok(more.every(e => e.ja && e.en));
  });
});
