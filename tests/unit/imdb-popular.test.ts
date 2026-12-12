import { describe, expect, it } from 'vitest';
import { loadPopular, popOf, relevance, useImdb } from '../../src/lib/imdb';

describe('IMDb popular list', () => {
  it('matches library titles and ranks mainstream first', async () => {
    loadPopular();
    await new Promise<void>((r) => { const u = useImdb.subscribe(() => { u(); r(); }); });
    expect(popOf('The Matrix', 1999, 'm')?.tt).toBe('tt0133093');
    expect(popOf('Se7en', 1995, 'm')?.tt).toBe('tt0114369');
    expect(popOf('Breaking Bad', undefined, 's')?.v).toBeGreaterThan(1e6);
    expect(popOf('Some Random Direct To Video Thing', 2019, 'm')).toBeUndefined();
    expect(relevance(undefined, 'Inception', 2010)).toBeGreaterThan(relevance(undefined, 'Some Random Thing', 2019));
  });
});
