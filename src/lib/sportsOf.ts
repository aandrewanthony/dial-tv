/**
 * Which sport a channel is about, for the Sports section of the Live TV rail.
 *  - By name/group (static): "NFL Network" → football, "beIN Sports" → soccer, "SEC Network" → college.
 *    Sports-category channels that name no sport ("ESPN", "FS1", "TSN 2") are "Sports networks".
 *  - By what's on now (live): the guide programme ("NFL Football", "Premier League") or a live game
 *    matched to the channel's broadcast (CBS during an NFL game counts as football right now).
 */
import type { League } from '../types';

export type SportKey =
  | 'football' | 'basketball' | 'baseball' | 'hockey' | 'soccer' | 'college' | 'tennis' | 'golf'
  | 'fighting' | 'wrestling' | 'motor' | 'horse' | 'rugby' | 'cricket' | 'olympics' | 'networks'
  | 'billiards' | 'darts' | 'bowling' | 'poker' | 'cycling' | 'lacrosse' | 'volleyball' | 'athletics'
  | 'rodeo' | 'pickleball' | 'esports' | 'outdoors';

export const SPORTS: { key: SportKey; label: string; icon: string }[] = [
  { key: 'football', label: 'Football', icon: '🏈' },
  { key: 'basketball', label: 'Basketball', icon: '🏀' },
  { key: 'baseball', label: 'Baseball', icon: '⚾' },
  { key: 'hockey', label: 'Hockey', icon: '🏒' },
  { key: 'soccer', label: 'Soccer', icon: '⚽' },
  { key: 'college', label: 'College', icon: '🎓' },
  { key: 'tennis', label: 'Tennis', icon: '🎾' },
  { key: 'golf', label: 'Golf', icon: '⛳' },
  { key: 'fighting', label: 'Boxing & MMA', icon: '🥊' },
  { key: 'wrestling', label: 'Wrestling', icon: '🤼' },
  { key: 'motor', label: 'Motorsports', icon: '🏎️' },
  { key: 'horse', label: 'Horse racing', icon: '🏇' },
  { key: 'rugby', label: 'Rugby', icon: '🏉' },
  { key: 'cricket', label: 'Cricket', icon: '🏏' },
  { key: 'olympics', label: 'Olympics', icon: '🏅' },
  { key: 'billiards', label: 'Billiards', icon: '🎱' },
  { key: 'darts', label: 'Darts', icon: '🎯' },
  { key: 'bowling', label: 'Bowling', icon: '🎳' },
  { key: 'poker', label: 'Poker', icon: '🃏' },
  { key: 'cycling', label: 'Cycling', icon: '🚴' },
  { key: 'lacrosse', label: 'Lacrosse', icon: '🥍' },
  { key: 'volleyball', label: 'Volleyball', icon: '🏐' },
  { key: 'athletics', label: 'Track & field', icon: '🏃' },
  { key: 'rodeo', label: 'Rodeo & bull riding', icon: '🐂' },
  { key: 'pickleball', label: 'Pickleball', icon: '🏓' },
  { key: 'esports', label: 'Esports', icon: '🎮' },
  { key: 'outdoors', label: 'Fishing & outdoors', icon: '🎣' },
  { key: 'networks', label: 'Sports networks', icon: '📺' },
];

/**
 * Dial TV Sports tabs. Racing: motorsports and horse racing. More Sports: the one-offs
 * (billiards, darts, bowling, rodeo…). Pro / College: the big team sports split by level.
 */
export type SportsTab = 'all' | 'pro' | 'college' | 'racing' | 'more';
export const SPORTS_TABS: { key: SportsTab; label: string; icon: string }[] = [
  { key: 'all', label: 'All sports', icon: '🏆' },
  { key: 'pro', label: 'Pro', icon: '⭐' },
  { key: 'college', label: 'College', icon: '🎓' },
  { key: 'racing', label: 'Racing', icon: '🏁' },
  { key: 'more', label: 'More Sports', icon: '🎯' },
];
const TEAM: SportKey[] = ['football', 'basketball', 'baseball', 'hockey', 'soccer', 'lacrosse', 'volleyball'];
const MORE: SportKey[] = ['billiards', 'darts', 'bowling', 'poker', 'cycling', 'athletics', 'rodeo', 'pickleball', 'esports', 'outdoors', 'rugby', 'cricket', 'olympics', 'lacrosse', 'volleyball', 'tennis', 'golf', 'fighting', 'wrestling'];
/** Sports shown under a tab. */
export function sportsForTab(tab: SportsTab): SportKey[] {
  switch (tab) {
    case 'racing': return ['motor', 'horse'];
    case 'more': return MORE;
    case 'college': return [...TEAM, 'college'];
    case 'pro': return [...TEAM, 'tennis', 'golf', 'fighting', 'wrestling', 'networks'];
    default: return SPORTS.map((s) => s.key);
  }
}

/** College-level by name / group / programme: NCAA, conference networks, "College Football"… */
export const COLLEGE_RE = /college|ncaa[fbmw]?|b1g|big ten|btnd?|sec network|secn|acc network|accn|pac[- ]?12|longhorn network|espnu|flocollege|universit|nit|march madness|bowl game|cfp|big 12|big east|mountain west/i;

export const sportInfo = (k: SportKey) => SPORTS.find((s) => s.key === k)!;

// Order matters only for the single-sport title match (first hit wins); names can match several.
const RULES: [SportKey, RegExp][] = [
  ['horse', /\btvg\b|horse|equestrian|racing uk|sky sports racing|fanduel racing|at the races|racetrack|\bpremier racing/],
  ['football', /\bnfl\b|red ?zone|sunday ticket|\bcfl\b|\bxfl\b|\bufl\b|american football|\bncaaf\b|college football|monday night football|thursday night football|sunday night football/],
  ['basketball', /\bnba\b|\bwnba\b|basketball|\bncaab\b|\bncaam\b|march madness|league pass|euroleague|\bg league\b/],
  ['baseball', /\bmlb\b|baseball|extra innings|\bmilb\b|world series/],
  ['hockey', /\bnhl\b|hockey|center ice|\bkhl\b|\bahl\b|stanley cup/],
  ['soccer', /soccer|f[uú]tbol|futebol|premier league|\bepl\b|la ?liga|serie a\b|bundesliga|ligue 1|champions league|europa league|\bucl\b|\bmls\b|\bbein\b|\btudn\b|deportes|\bfifa\b|\buefa\b|eredivisie|liga mx|\bcopa\b|golazo|gol ?tv|\bspfl\b|\befl\b|\bfa cup\b|world cup|calcio/],
  ['college', /\bb1g\b|sec network|\bsecn\b|acc network|\baccn\b|big ten|\bbtn\b|pac[- ]?12|longhorn network|\bespnu\b|\bncaa\b|college/],
  ['tennis', /tennis|\bwta\b|\batp\b|wimbledon|roland garros|us open tennis/],
  ['golf', /golf|\bpga\b|\blpga\b|\bliv\b|masters tournament|ryder cup/],
  ['fighting', /\bufc\b|boxing|\bmma\b|bellator|\bpfl\b|fight|top rank|\bpbc\b|\bppv\b/],
  ['wrestling', /\bwwe\b|\baew\b|wrestling|\btna\b|\broh\b|\bnjpw\b|smackdown|\braw\b/],
  ['motor', /\bf1\b|formula ?1|formula one|nascar|motogp|indycar|motorsports?|motor sports?|\bspeed\b|racing|rally|\bimsa\b|supercross/],
  ['billiards', /billiard|\bpool\b|snooker|9[- ]?ball|8[- ]?ball|mosconi|matchroom pool/],
  ['darts', /\bdarts?\b|\bpdc\b|\bbdo\b/],
  ['bowling', /bowling|\bpba\b/],
  ['poker', /poker|\bwsop\b|world series of poker/],
  ['cycling', /cycling|tour de france|giro d|vuelta|velodrome|\bbmx\b/],
  ['lacrosse', /lacrosse|\bpll\b|\bnll\b/],
  ['volleyball', /volleyball|\bavp\b/],
  ['athletics', /track (and|&) field|athletics|marathon|diamond league|\bnyrr\b/],
  ['rodeo', /rodeo|\bpbr\b|bull ?riding|\bnfr\b/],
  ['pickleball', /pickleball|\bppa\b|\bmlp\b/],
  ['esports', /e-?sports|\bleague of legends\b|call of duty league|\bcdl\b/],
  ['outdoors', /fishing|hunting|outdoor channel|sportsman|\bbassmaster|\bmlf\b/],
  ['rugby', /rugby|\bnrl\b|super league/],
  ['cricket', /cricket|willow|\bipl\b|\bbbl\b|\bt20\b/],
  ['olympics', /olympic|paralympic/],
];

const NOT_US = /^(?!US$|CA$)/;

const nameCache = new Map<string, SportKey[]>();

/** Sports a channel covers by its name and provider group. `country` resolves "Football" (soccer outside US/CA). */
export function sportsOfName(name: string, group = '', country?: string): SportKey[] {
  const key = `${name}\u0000${group}\u0000${country ?? ''}`;
  const hit = nameCache.get(key);
  if (hit) return hit;
  const text = `${name} ${group}`.toLowerCase();
  const out: SportKey[] = [];
  for (const [k, re] of RULES) if (re.test(text)) out.push(k);
  // A plain "Football" outside the US and Canada is soccer.
  if (!out.length && /\bfootball\b/.test(text)) out.push(country && NOT_US.test(country) ? 'soccer' : 'football');
  // "Horse racing" is not motorsport.
  const res = out.includes('horse') ? out.filter((k) => k !== 'motor') : out;
  if (nameCache.size > 100_000) nameCache.clear();
  nameCache.set(key, res);
  return res;
}

/** The sport of a guide programme ("NFL Football", "MLS Soccer"), if it's a game/event. */
export function sportOfProgram(title: string, category = '', country?: string): SportKey | undefined {
  const text = `${title} ${category}`.toLowerCase();
  if (/college football|ncaa football|\bncaaf\b/.test(text)) return 'football';
  if (/college basketball|ncaa basketball|\bncaab\b|\bncaam\b/.test(text)) return 'basketball';
  for (const [k, re] of RULES) {
    // Programme titles: skip the network-ish rules that would mislabel shows ("Raw" talk shows, "College GameDay").
    if (k === 'college' || k === 'networks') continue;
    if (re.test(text)) return k;
  }
  if (/\bfootball\b/.test(text)) return country && NOT_US.test(country) ? 'soccer' : 'football';
  return undefined;
}

export function sportOfLeague(l: League): SportKey {
  switch (l) {
    case 'nfl': case 'ncaaf': return 'football';
    case 'nba': case 'wnba': case 'ncaam': return 'basketball';
    case 'mlb': return 'baseball';
    case 'nhl': return 'hockey';
    default: return 'soccer';
  }
}
