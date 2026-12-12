import { describe, expect, it } from 'vitest';
import { matchKey, parseVodName, titlesMatch } from '../../src/lib/vodTitle';
import { fromTvmaze, fromWikipedia, labelVariants, normGenres, parseWikidata, pickWikidata, plainText } from '../../src/lib/vodMeta';

describe('VOD titles', () => {
  it('cleans release names into title + year', () => {
    expect(parseVodName('Lyst (2017) 5 1-WORLD [WEB]')).toEqual({ title: 'Lyst', year: 2017 });
    expect(parseVodName('Cek Khodam (2026) 1080p WEBRip-WORLD [1080p] [WEBRip] [WEB]')).toEqual({ title: 'Cek Khodam', year: 2026 });
    expect(parseVodName('Better Off Dead... (1985) [1080p] [BluRay]')).toEqual({ title: 'Better Off Dead...', year: 1985 });
    expect(parseVodName('The.Thing.1982.1080p.BluRay.x264')).toEqual({ title: 'The Thing', year: 1982 });
    expect(parseVodName('EN| Blade Runner 2049 (2017)')).toEqual({ title: 'Blade Runner 2049', year: 2017 });
    expect(parseVodName('1917 (2019)')).toEqual({ title: '1917', year: 2019 });
    expect(parseVodName('Droid House [1080p] [WEBRip] [WEB]')).toEqual({ title: 'Droid House' });
  });
  it('matches titles loosely but not wrongly', () => {
    expect(matchKey('Law & Order: SVU')).toBe('law and order svu');
    expect(titlesMatch('The Countess', 'Countess')).toBe(true);
    expect(titlesMatch("She's Making a List", 'Shes Making a List')).toBe(true);
    expect(titlesMatch('Envious', 'Envious Woman')).toBe(false);
    expect(titlesMatch('Mission: Impossible', 'Mission: Impossible - Dead Reckoning')).toBe(true);
  });
});

describe('metadata parsers', () => {
  it('normalizes genres from every source', () => {
    expect(normGenres(['drama film', 'romantic comedy film'])).toEqual(['Drama', 'Romance', 'Comedy']);
    expect(normGenres(['Action & Adventure'])).toEqual(['Action', 'Adventure']);
    expect(normGenres(['Science-Fiction', 'Talk Show'])).toEqual(['Science Fiction', 'Talk Show']);
  });
  it('reads TVmaze and rejects a different show', () => {
    const j = { name: 'The Simpsons', premiered: '1989-12-17', type: 'Animation', genres: ['Comedy', 'Family'], network: { name: 'FOX' }, summary: '<p>Set in <b>Springfield</b> &amp; more.</p>', rating: { average: 8.9 }, image: { original: 'http://img/x.jpg' }, _embedded: { cast: [{ person: { name: 'Dan Castellaneta' } }] } };
    const m = fromTvmaze('The Simpsons', j)!;
    expect(m).toMatchObject({ year: 1989, network: 'FOX', plot: 'Set in Springfield & more.', score: 8.9, cast: ['Dan Castellaneta'], poster: 'https://img/x.jpg' });
    expect(m.genres).toEqual(['Comedy', 'Family', 'Animation']);
    expect(fromTvmaze('Envious', { ...j, name: 'Envious Woman' })).toBeNull();
    expect(plainText('a<br>b')).toBe('a\nb');
  });
  it('picks the Wikidata film by label variant and year', () => {
    const row = (film: string, t: string, k: string, v: string, vLabel?: string, sl?: string) => ({
      film: { value: film }, t: { value: t }, k: { value: k }, v: { value: v }, ...(vLabel ? { vLabel: { value: vLabel } } : {}), ...(sl ? { sl: { value: sl } } : {}),
    });
    const j = { results: { bindings: [
      row('Q1', 'Fight to the Death', 'y', '1993-01-01T00:00:00Z'), row('Q1', 'Fight to the Death', 'd', 'Q9', 'Ann Director'),
      row('Q1', 'Fight to the Death', 'c', 'Q10', 'Minor Actor', '3'), row('Q1', 'Fight to the Death', 'c', 'Q11', 'Star Actor', '80'),
      row('Q1', 'Fight to the Death', 'g', 'Q12', 'action film'), row('Q1', 'Fight to the Death', 'p', 'https://en.wikipedia.org/wiki/Fight_to_the_Death'),
      row('Q2', 'Fight to the Death', 'y', '2015-01-01T00:00:00Z'),
    ] } };
    expect(labelVariants('Fight To The Death')).toContain('Fight to the Death');
    const m = pickWikidata({ key: 'k', title: 'Fight To The Death', year: 1993 }, parseWikidata(j))!;
    expect(m).toMatchObject({ year: 1993, directors: ['Ann Director'], cast: ['Star Actor', 'Minor Actor'], genres: ['Action'], wp: 'Fight to the Death' });
    expect(pickWikidata({ key: 'k', title: 'Fight To The Death', year: 2004 }, parseWikidata(j))).toBeNull();
  });
  it('maps Wikipedia intros back through redirects', () => {
    const j = { query: { redirects: [{ from: 'Old Name', to: 'New Name' }], pages: { 1: { title: 'New Name', extract: 'A 1993 film.', thumbnail: { source: 'https://upload.wikimedia.org/p.jpg' } } } } };
    expect(fromWikipedia(j).get('Old Name')).toEqual({ plot: 'A 1993 film.', poster: 'https://upload.wikimedia.org/p.jpg' });
  });
});
