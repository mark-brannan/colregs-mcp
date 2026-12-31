// The tools. Thin: each one calls the engine or reads a data file, then
// hands the result to shape.ts or straight through. No semantics of its own.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { evaluate } from 'colregs-engine';
import type { Circumstances, FactRecord } from 'colregs-engine';
import { z } from 'zod';

import {
  COLREGS_VERSION,
  facts as factsData,
  lights,
  paragraphKeys,
  rangeMembers,
  rules,
  sounds,
} from './data.js';
import type { SituationField } from './data.js';
import { shapeEvaluation } from './shape.js';

const require_ = (await import('node:module')).createRequire(import.meta.url);
export const VERSION: string = (require_('../package.json') as { version: string }).version;

// Appended to every tool description. The wording is deliberately the same
// on every tool so a client that shows one tool shows the limits.
export const NOT_FOR_NAVIGATION =
  'Not for navigation. ' +
  'Coverage: COLREGS Part C lights only, international (high seas) text only, ' +
  'lights at night only (no day shapes; sound signals only as the Rule 35 entries that bind ' +
  'self and as heard from another vessel; no Part B steering rules), ' +
  'evaluated against pre-release colregs data (0.x), whose content is still being ' +
  'checked. Every entry id and paragraph cite in a response is verbatim from the ' +
  'colregs data package; nothing is paraphrased. This tool surface is a 0.0.x ' +
  'preview and will change without notice.';

// Server-level instructions. Clients put this in the model's context for the
// whole session, so it says only what no tool description already says.
export const INSTRUCTIONS =
  NOT_FOR_NAVIGATION +
  '\n\n' +
  'When signals.lawful_displays.count is greater than 1, every option is equally lawful and ' +
  'the answer is all of them. Quote rule text from cited_paragraphs or rule_text, ' +
  'never from memory.';

const PLURAL_ANSWER =
  'A fact record describes a situation, not a fitted vessel: colregs data/facts.json ' +
  'has no equipment fact, so nothing in the input can settle a choice the Rules leave ' +
  'to how the vessel is fitted or what the skipper elects, such as Rule 25(b), the ' +
  'combined masthead lantern a sailing vessel under 20 m may carry, against Rule 25(c), ' +
  'the all-round red over green she may add. When lawful_displays.count is greater than 1, ' +
  'every option is equally lawful, the correct report is all of them, and reporting any ' +
  'one as "the" display for this vessel is wrong. Displays are listed in the order to ' +
  'consider the rules in, most specific concession first, and the first is the one a ' +
  'vessel of that description usually shows. Each option numbers itself "n of count", ' +
  'names the choice entries that distinguish it (chosen) and lists its lights with their ' +
  'own modality, so "shall" and "may" lights in one display are never merged.';

const CHECK_VERSIONS = (): void => {
  // rule_text and light read this package's colregs; evaluate reads the
  // engine's. They dedupe to one copy under a compatible range, but a
  // split install would cite paragraphs from one release against entries
  // from another and nothing in a response could show it.
  const engineSees = evaluate({ self: { fact: {} } }).signals?.colregs.version;
  if (engineSees !== COLREGS_VERSION) {
    throw new Error(
      `colregs version split: colregs-engine resolved colregs@${engineSees}, ` +
        `colregs-mcp resolved colregs@${COLREGS_VERSION}. Reinstall so both use one release.`,
    );
  }
};

/** Input schema for a fact record, built from facts.json so it follows the
 * data. Derived facts are never accepted: a consumer does not supply them.
 * Every field is optional; an absent fact never satisfies a predicate
 * (colregs "Predicate semantics"), so leaving one out can only remove
 * entries, never add them. */
function buildFactRecordSchema() {
  const shape: Record<string, z.ZodTypeAny> = {};
  const withNote = (s: z.ZodTypeAny, cite?: string, note?: string) => {
    const parts = [cite ? `Cite ${cite}.` : '', note ?? ''].filter(Boolean);
    return parts.length ? s.describe(parts.join(' ')) : s;
  };
  for (const [key, axis] of Object.entries(factsData.axes)) {
    const cites = Object.entries(axis.cites ?? {})
      .map(([v, c]) => `${v}: ${c}`)
      .join('; ');
    shape[key] = withNote(
      z.enum(axis.values as [string, ...string[]]).optional(),
      undefined,
      [cites && `Cites: ${cites}.`, axis.note].filter(Boolean).join(' '),
    );
  }
  for (const [key, f] of Object.entries(factsData.modifiers)) {
    shape[key] = withNote(
      z.boolean().optional(),
      undefined,
      [f.refines && `Refines ${f.refines}.`, f.note].filter(Boolean).join(' '),
    );
  }
  for (const [key, f] of Object.entries(factsData.numerics)) {
    shape[key] = withNote(
      z.number().optional(),
      f.cite,
      [f.unit && `Unit: ${f.unit}.`, f.note].filter(Boolean).join(' '),
    );
  }
  for (const [key, f] of Object.entries(factsData.booleans)) {
    shape[key] = withNote(z.boolean().optional(), f.cite, f.note);
  }
  for (const [key, f] of Object.entries(factsData.enums)) {
    // Coverage is night only, so a daytime record is refused, not half answered.
    if (key === 'fact:time') continue;
    shape[key] = withNote(z.enum(f.values as [string, ...string[]]).optional(), f.cite, f.note);
  }
  return z.object(shape).strict();
}

// Schemas used more than once carry an `id`, so tools/list emits each once
// under definitions and points at it, instead of inlining every copy.
const factRecordSchema = buildFactRecordSchema().meta({ id: 'FactRecord' });

// What couldBe is drawn from, and what it can never hold. The engine reads a
// note back against these two vessels and no others.
const CANDIDATES =
  'couldBe is drawn from two kinds of vessel only, power-driven and sailing, each underway ' +
  'with activity:none and no length. No other vessel is tried, so none is ever listed, ' +
  'however well she fits: at anchor, aground, not under command, restricted in her ability to ' +
  'manoeuvre, constrained by her draught, fishing, trawling, towing, pushing, being towed, on ' +
  'pilotage duty, under oars, or showing lights only her length allows. One prolonged and two ' +
  'short blasts return the sailing vessel alone, though Rule 35(c) gives that signal to ' +
  'vessels not under command, restricted, constrained, fishing, and towing or pushing as ' +
  'well. So a single candidate does not identify her, and the appraisal resting on it holds ' +
  'only if she is one of the two. An empty couldBe means nothing readable was noted or ' +
  'neither of the two was matched, never that no vessel fits: both sidelights made out at ' +
  'once, a vessel seen head on, match nothing.';

const LIGHTS_BY_ID =
  'Lights are matched by id alone: colour, number and arrangement cannot be reported and are ' +
  "not compared. One all-round light of any colour matches Rule 25(c)'s two, red over green, " +
  'and returns a sailing vessel, though a vessel of less than 50 m at anchor may show a ' +
  'single all-round white one, Rule 30(b). Say what was seen beside any candidate resting on ' +
  'light:all_round.';

// Self's records are one each, and the engine pairs them with every other vessel.
const SELF_PER_PAIR =
  "Self's one value is read against every vessel in others: with more than one, evaluate " +
  'each pair on its own.';

const OVERTAKING =
  'Overtaking, Rule 13, is read two ways. From geometry, 13(b): the overtaken vessel has ' +
  'geo:rel_bearing_deg between 112.5 and 247.5 and hist:was_overtaking false, and ' +
  "others[].geo has geo:tcpa_s above 0. From history, 13(d): the overtaking vessel's own " +
  'hist:was_overtaking is true. hist:was_overtaking left out is not read as false: head-on, ' +
  'crossing and most roles under Rules 12, 15 and 18 need it false and go missing without ' +
  'it. State it on self and on every other vessel, with geo:tcpa_s. False on the overtaking ' +
  "vessel, with geo:tcpa_s or the other's hist:was_overtaking left out, hides that she is " +
  'overtaking, and Rule 18 can then name her stand-on. Geometry also needs the overtaken ' +
  "vessel's geo:rel_bearing_deg, or kin:heading_deg on both with bearing_deg: without " +
  'either the overtaking is hidden the same way. ' +
  SELF_PER_PAIR;

// The limits in brief. A client may cut a tool description at 4,096 characters,
// so each is said in full on the schema field it bears on.
const CANDIDATES_BRIEF =
  'couldBe is drawn only from power-driven and sailing vessels underway with activity:none ' +
  'and no length: none at anchor, fishing, towing or otherwise is ever listed, so one ' +
  'candidate does not identify her, and empty never means no vessel fits.';

const LIGHTS_BRIEF =
  'Lights are matched by id alone, not colour, number or arrangement: one all-round light ' +
  "reads as 25(c)'s sailing vessel, though it may be a vessel at anchor, 30(b).";

const OVERTAKING_BRIEF =
  'Overtaking, Rule 13: state hist:was_overtaking on self and every other vessel, geo:tcpa_s, ' +
  "and the overtaken vessel's geo:rel_bearing_deg (or kin:heading_deg on both and " +
  'bearing_deg), or it can be ' +
  'hidden and the overtaking vessel named stand-on. ' +
  SELF_PER_PAIR;

// The rest of a Circumstances record as colregs-engine's unified evaluate
// reads it, built from facts.json `situation` so every key it accepts is
// named, with the data's own note.
const NULLABLE = new Set(['hist:latched_at_s']);

// Said after the data's note where that note alone would mislead about `evaluate`.
const EVALUATE_NOTES: Record<string, string> = {
  'kin:position':
    'evaluate derives no range or bearing from it: give bearing_deg, range_nm and ' +
    'geo:rel_bearing_deg (which it can derive from kin:heading_deg on both with bearing_deg).',
  'kin:sog_kn':
    'evaluate reads no speed and derives no CPA or TCPA from it: its 13(b) also needs ' +
    'geo:tcpa_s stated above 0.',
  'geo:tcpa_s':
    'Not derived from positions, headings and speeds. Rule 13 from geometry and 7(d)(i) apply ' +
    'only when it is stated above 0.',
  'geo:risk_of_collision':
    'Rules 12, 14 and 15 give nothing unless this is stated true. It is not taken from CPA, ' +
    'TCPA or bearing change, even where 7(d)(i) reports the risk as asserted.',
};

function situationField(key: string, f: SituationField): z.ZodTypeAny {
  const base =
    f.type === 'boolean'
      ? z.boolean()
      : f.type === 'number'
        ? z.number()
        : f.type === 'enum'
          ? z.enum(f.values as [string, ...string[]])
          : f.type === 'position'
            ? z.object({ latitude: z.number(), longitude: z.number() }).strict()
            : undefined;
  if (!base) throw new Error(`facts.json situation: no input type for '${key}' (${f.type}).`);
  const about = [
    f.cite && `Cite ${f.cite}.`,
    f.unit && `Unit: ${f.unit}.`,
    f.note,
    EVALUATE_NOTES[key],
  ]
    .filter(Boolean)
    .join(' ');
  return (NULLABLE.has(key) ? base.nullable() : base).optional().describe(about);
}

/** Facts of one class. Keys without a prefix are the data's own prose. */
function situationRecord(fields: Record<string, SituationField>, omit: string[] = []) {
  return z
    .object(
      Object.fromEntries(
        Object.entries(fields)
          .filter(([key]) => key.includes(':') && !omit.includes(key))
          .map(([key, f]) => [key, situationField(key, f)]),
      ),
    )
    .strict();
}

const { kinematics, geometry, history, environment, acts } = factsData.situation;
const kinSchema = situationRecord(kinematics).meta({ id: 'Kinematics' });
const actSchema = situationRecord(acts).meta({ id: 'Acts' });
const histSchema = situationRecord(history).meta({ id: 'History', description: OVERTAKING });
const ownGeoSchema = situationRecord(geometry.directional);
// The engine refuses these two here: `detected` and `range_nm` say them.
const otherGeoSchema = situationRecord({ ...geometry.directional, ...geometry.symmetric }, [
  'geo:in_sight',
  'geo:range_m',
]);

// One vessel's detections of another: a set of means, each yes or no.
const detectedSet = z
  .object({
    visual: z.boolean().optional(),
    sound: z.boolean().optional(),
    radar: z.boolean().optional(),
    ais: z.boolean().optional(),
    vhf: z.boolean().optional(),
    assumed: z.boolean().optional(),
  })
  .strict()
  .meta({
    id: 'DetectedSet',
    description:
      'How one vessel detects another, each means yes or no: `visual` is Rule 3(k) in sight; ' +
      '`radar` without `visual` is Rule 19(d) radar alone; `sound` is heard.',
  });

const detectedMap = z.record(z.string(), detectedSet).meta({
  id: 'DetectedMap',
  description: "Her detections of the others, keyed by each one's `id`.",
});

const vesselId = () =>
  z
    .string()
    .optional()
    .describe('Her name in the record, what `detected` maps and `observed` notes call her by.');

const ids = (record: Record<string, unknown>) => Object.keys(record) as [string, ...string[]];

// One note: a thing one vessel saw, heard or held. The vocabularies come from
// the data; which keys go with which means is the engine's to check. The arc
// and the signal elements are loose because the engine accepts extra keys there.
const observedNote = z
  .object({
    means: z.enum(['visual', 'sound', 'radar', 'ais', 'vhf']),
    of: z
      .string()
      .optional()
      .describe('The `id` of the vessel it was. Leave out when nobody knows whose it was.'),
    inferred: z
      .boolean()
      .optional()
      .describe(
        'True when `of` is only a guess: the note is then read both as hers and as not hers.',
      ),
    bearing_rel_deg: z
      .union([z.number(), z.looseObject({ from_deg: z.number(), to_deg: z.number() })])
      .optional()
      .describe(
        "Clockwise from the observer's own bow: a number, or an arc when only roughly known " +
          '({from_deg: 270, to_deg: 90} is forward of the beam).',
      ),
    range_nm: z.number().optional(),
    lights: z
      .array(z.enum(ids(lights.lights)))
      .optional()
      .describe(
        '`visual` only: the lights made out. List every one; a light the Rules would have her ' +
          'show the observer and that is missing here counts against a candidate. ' +
          LIGHTS_BY_ID,
      ),
    signal: z
      .array(z.looseObject({ element: z.enum(ids(sounds.elements)), count: z.number().optional() }))
      .optional()
      .describe('`sound` only: the signal heard, its elements in order. `count` defaults to 1.'),
  })
  .strict()
  .meta({
    id: 'Observed',
    description: 'One thing the vessel carrying this note saw, heard or held. ' + CANDIDATES,
  });

const observedNotes = (description: string) =>
  z.array(observedNote).optional().describe(description);

function vesselSchema() {
  return z
    .object({
      id: vesselId(),
      fact: factRecordSchema.describe('What this vessel is and is doing.'),
      kin: kinSchema
        .optional()
        .describe('Absolute kinematic state (position, heading, speed, dynamics).'),
      geo: ownGeoSchema
        .optional()
        .describe(
          'Geometry measured from her own frame (relative bearing, windward). Each value on ' +
            'self is read against every vessel in others. With more than one, put each ' +
            "vessel's bearing in her own others[].bearing_deg, which replaces self's " +
            'geo:rel_bearing_deg for that pair; for geo:windward, evaluate each pair on its own.',
        ),
      act: actSchema
        .optional()
        .describe('What she is doing or intending now, stated, never derived.'),
      hist: histSchema
        .optional()
        .describe(
          'What has already been true of self: whether she was the overtaking vessel. ' +
            SELF_PER_PAIR,
        ),
      detected: detectedMap.optional(),
      observed: observedNotes(
        "Self's own notes, of any other vessel or of nobody known. A note naming a vessel " +
          'surely also fills her detection, bearing and range.',
      ),
    })
    .strict();
}

function otherSchema() {
  return z
    .object({
      id: vesselId(),
      detected: z
        .union([detectedSet, detectedMap])
        .optional()
        .describe(
          "Either one set, inline: self's detections of her. Or her own detections of the " +
            'others, keyed by id. When neither vessel says anything of detecting the other, ' +
            'whether they are in sight is unsaid, and no rule that turns on it is applied.',
        ),
      bearing_deg: z.number().optional().describe("Her bearing relative to self's heading."),
      range_nm: z.number().optional().describe('Her range from self, nautical miles.'),
      fact: factRecordSchema
        .optional()
        .describe(
          'What she is, as asserted by the caller; the appraisal then rests on it. Leave it out ' +
            "or empty to rest on what self's notes indicate. Left out, she needs a note of " +
            "her in self's `observed`.",
        ),
      observed: observedNotes(
        "Her own notes: what she saw, heard or held. What self made out of her goes in self's " +
          '`observed`.',
      ),
      kin: kinSchema.optional().describe('Her absolute kinematic state.'),
      geo: otherGeoSchema
        .optional()
        .describe(
          'Geometry about her. geo:rel_bearing_deg and geo:windward are measured from her own ' +
            'frame, so geo:rel_bearing_deg is the bearing of self off her bow; the rest is the ' +
            "pair's. In sight is said with `detected` and range with `range_nm`, not here.",
        ),
      act: actSchema.optional().describe('What she is doing or intending now.'),
      hist: histSchema
        .optional()
        .describe('What has already been true of her: whether she was the overtaking vessel.'),
    })
    .strict();
}

function circumstancesSchema() {
  return z
    .object({
      self: vesselSchema()
        .optional()
        .describe('The vessel whose obligations and signals are read.'),
      others: z
        .array(otherSchema())
        .optional()
        .describe('The other vessels, each as self knows her.'),
      conditions: situationRecord(environment)
        .optional()
        .describe('The water: narrow channel, traffic lane.'),
    })
    .strict();
}

// First field of every response, success or error. Descriptions are read once
// at connect time; the response is what a model has in front of it when it answers.
export const RESPONSE_WARNING =
  'Not for navigation. COLREGS Part C lights only, international text only, night only, ' +
  'evaluated against pre-release colregs data (0.x). Do not use this to decide what to ' +
  'show or what you are looking at on the water.';

const json = (value: unknown): CallToolResult => {
  const body = { warning: RESPONSE_WARNING, ...(value as Record<string, unknown>) };
  return {
    content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
    structuredContent: body,
  };
};

const failure = (message: string, detail?: Record<string, unknown>): CallToolResult => ({
  isError: true,
  content: [
    {
      type: 'text',
      text: JSON.stringify({ warning: RESPONSE_WARNING, error: message, ...detail }, null, 2),
    },
  ],
});

function withEngine<T>(fn: () => T): CallToolResult {
  try {
    return json(fn());
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  }
}

export function createServer(): McpServer {
  CHECK_VERSIONS();
  const server = new McpServer(
    { name: 'colregs-mcp', version: VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'evaluate',
    {
      title: 'Evaluate the circumstances',
      description:
        'One evaluation of the circumstances one vessel is in, under the COLREGS, with ' +
        'three readings. signals: every complete, lawful set of navigation lights self ' +
        'may show, from her fact record (propulsion, activity, position, length, and the ' +
        'other facts in colregs data/facts.json): the applied entries; exempted (relieved ' +
        "by a rel:exempts entry) and overridden (displaced by a superior obligation's " +
        'rel:overrides) entries, each with the entry that did it; and lawful_displays: ' +
        '{count, relation, options}. relation is "none", "exactly_one" or "any_one_of". ' +
        PLURAL_ANSWER +
        ' optional_additions are lawful extras (relation any_subset_of) that do not ' +
        'multiply the displays. An applied Rule 35 entry binds her to a sound signal, ' +
        'which lawful_displays (lights only) does not show. Every id carries its ' +
        'paragraph cite, and cited_paragraphs holds the verbatim text of each. ' +
        'appraisal: what Part B requires of self on her own, then against each other ' +
        "vessel (kind of encounter, risk of collision, each vessel's role). restedOn says " +
        'whether that rests on her asserted fact, on what her signals indicated, or on ' +
        'nothing. When what she could be changes the answer, there is no evaluation but ' +
        "candidates, one evaluation each: self's role may differ between them, none is " +
        'preferred, and the correct report is all of them and what decides. indicated: per ' +
        "other vessel, what self's observed notes say she could be. couldBe lists each " +
        'candidate that fits, with the entries behind it (by) and the means that bear it out; ' +
        'means without visual, where lights were made out, says a light she must show self ' +
        'was not made out. ' +
        CANDIDATES_BRIEF +
        ' ' +
        LIGHTS_BRIEF +
        ' decides, here and in appraisal, lists paths into the circumstances to what would ' +
        'settle it, such as ' +
        'others[0].fact.fact:propulsion. inSight is false also when ' +
        'nothing was said of detection. ' +
        OVERTAKING_BRIEF +
        ' ' +
        "appraisal and indicated are colregs-engine's, as returned, without signals' cite " +
        'resolution. Compliance over time is not read yet. ' +
        NOT_FOR_NAVIGATION,
      inputSchema: { circumstances: circumstancesSchema() },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ circumstances }) =>
      withEngine(() => {
        const c = circumstances as Circumstances;
        const ev = evaluate(c);
        const signals = ev.signals;
        return {
          colregs: { version: COLREGS_VERSION, source: 'resolved' },
          circumstances: c,
          appraisal: ev.appraisal,
          signals: signals && shapeEvaluation(c.self?.fact as FactRecord, signals),
          indicated: ev.indicated,
        };
      }),
  );

  server.registerTool(
    'rule_text',
    {
      title: 'Verbatim rule text',
      description:
        'The verbatim text of a COLREGS paragraph from colregs data/rules.json, by its ' +
        'cite as used in every other response here: a paragraph path such as "25(b)" or ' +
        '"26(c)(i)", a bare rule number such as "25" for every paragraph of that rule, ' +
        'or a range such as "24(a)(ii)-(iv)". The text is the International text as ' +
        'transcribed from the USCG amalgamated Navigation Rules; the response names ' +
        'the source and retrieval date. For a bare rule number or a range, gaps lists ' +
        'what it covers that has no text of its own, each with the reason. ' +
        NOT_FOR_NAVIGATION,
      inputSchema: {
        cite: z
          .string()
          .describe('Paragraph path, rule number or range, e.g. "25(b)", "25", "24(a)(ii)-(iv)".'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ cite }) => {
      const keys = paragraphKeys(cite);
      // A rule or range asked for must not read as whole where the corpus is short.
      const n = cite.trim();
      const members = new Set(rangeMembers(n));
      const bare = /^\d+$/.test(n);
      const short = rules.gaps
        .filter(
          (g) => members.has(g.path) || (bare && (g.path === n || g.path.startsWith(`${n}(`))),
        )
        .map((g) => ({ cite: g.path, reason: g.reason }));
      const gaps = short.length ? { gaps: short } : {};
      if (keys.length === 0) {
        const rule = /^(\d+)/.exec(cite.trim())?.[1];
        const gap = rules.gaps.find((g) => g.path === cite.trim());
        return failure(`no paragraph for cite '${cite}'`, {
          ...(gap ? { gap: gap.reason } : {}),
          ...gaps,
          ...(rule ? { known_cites_for_rule: paragraphKeys(rule) } : {}),
        });
      }
      return json({
        colregs: { version: COLREGS_VERSION },
        source: { source: rules.source, source_url: rules.source_url, retrieved: rules.retrieved },
        ...gaps,
        paragraphs: keys.map((k) => {
          const p = rules.paragraphs[k];
          return {
            cite: k,
            rule: p.rule,
            rule_title: p.rule_title,
            jurisdiction: p.jurisdiction,
            text: p.text,
          };
        }),
      });
    },
  );

  server.registerTool(
    'light',
    {
      title: 'Light definition',
      description:
        'The definition of one light from colregs data/lights.json, verbatim: name, ' +
        'the Rule 21 paragraph that defines it, colour, character, arc in degrees and ' +
        'placement. Ids are the light ids that evaluate returns in signals, such as ' +
        '"light:sidelights" or "light:all_round"; the "light:" prefix is optional. ' +
        'Arcs use the bearing convention returned alongside. ' +
        NOT_FOR_NAVIGATION,
      inputSchema: { id: z.string().describe('Light id, e.g. "light:masthead" or "masthead".') },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) => {
      const key = id.trim().startsWith('light:') ? id.trim() : `light:${id.trim()}`;
      const def = lights.lights[key];
      if (!def) return failure(`no light '${key}'`, { known_ids: Object.keys(lights.lights) });
      return json({
        colregs: { version: COLREGS_VERSION },
        id: key,
        definition: def,
        bearing_convention: lights.bearing_convention,
      });
    },
  );

  return server;
}
