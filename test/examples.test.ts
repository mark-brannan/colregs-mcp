// The two worked examples from colregs-engine's README, seen through the
// tools. These assert the response *shape* properties the package exists
// for; the engine's own tests own the semantics.

import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

import { rules } from '../src/data.js';
import { FISHING_AGROUND, MOTOR, SLOOP, TRAWLER_ANCHORED, call, connect } from './helpers.js';

const require = createRequire(import.meta.url);
const rulesJson = require('colregs/data/text/intl/2016/en-US.uscg.json');

let client: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => {
  client = await connect();
});

describe('evaluate, signals: the 12 m sloop shows one of three displays', () => {
  it('is structurally plural and every light keeps its modality and cite', async () => {
    const {
      isError,
      body: top,
      structured,
    } = await call(client, 'evaluate', { circumstances: { self: { fact: SLOOP } } });
    expect(isError).toBe(false);
    expect(structured).toEqual(top);
    expect(Object.keys(top)).toEqual([
      'warning',
      'colregs',
      'circumstances',
      'appraisal',
      'signals',
      'indicated',
    ]);
    const body = top.signals;

    expect(body.colregs).toEqual({ version: expect.any(String), source: 'resolved' });
    expect(body.facts).toEqual(SLOOP);
    expect(body.applied).toEqual([
      { id: 'rule:25a', cite: '25(a)', modality: 'modality:shall' },
      { id: 'rule:25b', cite: '25(b)', modality: 'modality:may' },
      { id: 'rule:25c', cite: '25(c)', modality: 'modality:may' },
    ]);
    expect(body.exempted).toEqual([]);
    expect(body.overridden).toEqual([]);

    const ld = body.lawful_displays;
    expect(Object.keys(ld)).toEqual(['count', 'relation', 'options']);
    expect(ld.count).toBe(3);
    expect(ld.relation).toBe('any_one_of');
    expect(ld.options.map((o: { option: number; of: number }) => [o.option, o.of])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    expect(ld.options.map((o: { chosen: { id: string }[] }) => o.chosen.map((c) => c.id))).toEqual([
      ['rule:25b'],
      [],
      ['rule:25c'],
    ]);

    // No top-level lights to mistake for "the answer".
    expect(body.lights).toBeUndefined();

    for (const o of ld.options) {
      for (const l of o.lights) {
        expect(['modality:shall', 'modality:may']).toContain(l.modality);
        expect(l.prescribed_by).toEqual({
          id: expect.any(String),
          cite: expect.stringMatching(/^\d+\(/),
        });
        expect(l.name).toEqual(expect.any(String));
      }
    }
    // Option 3 mixes obligations: 25(a)'s shall lights with 25(c)'s may lights.
    expect(ld.options[2].lights.map((l: { modality: string }) => l.modality)).toEqual([
      'modality:shall',
      'modality:shall',
      'modality:may',
      'modality:may',
    ]);
    expect(ld.options[2].lights[2]).toMatchObject({
      light: 'light:all_round',
      color: 'red',
      modality: 'modality:may',
      prescribed_by: { id: 'rule:25c', cite: '25(c)' },
    });

    expect(body.modality_key).toEqual({
      'modality:shall': expect.any(String),
      'modality:may': expect.any(String),
    });
    expect(body.cited_paragraphs['25(b)']).toBe(rulesJson.paragraphs['25(b)'].text);
    expect(Object.keys(body.cited_paragraphs).sort()).toEqual(['25(a)', '25(b)', '25(c)']);
  });
});

describe('evaluate, signals: a fishing vessel aground', () => {
  it('falls back to ordinary anchor lights, no Rule 26 entry firing', async () => {
    const { isError, body: top } = await call(client, 'evaluate', {
      circumstances: { self: { fact: FISHING_AGROUND } },
    });
    const body = top.signals;
    expect(isError).toBe(false);

    // colregs-engine#32 (open, unruled): whether a fishing vessel aground
    // shows a fishing-vessel identity alongside her anchor lights. As it
    // stands, no Rule 26 entry fires for `position:aground`, so she shows
    // the plain anchor lights of Rule 30 like any other vessel her length.
    expect(body.applied.map((a: { id: string }) => a.id)).toEqual(['rule:30d', 'rule:30d_i']);
    expect(body.overridden).toEqual([]);

    const ld = body.lawful_displays;
    expect(ld.count).toBe(2);
    expect(ld.relation).toBe('any_one_of');
    expect(ld.options.map((o: { chosen: { id: string }[] }) => o.chosen.map((c) => c.id))).toEqual([
      ['rule:30b'],
      ['rule:30a'],
    ]);
    const mods = ld.options.flatMap((o: { lights: { modality: string }[] }) =>
      o.lights.map((l) => l.modality),
    );
    expect(mods).toContain('modality:shall');
    expect(mods).toContain('modality:may');
    expect(mods).toContain('modality:shall-if-practicable');
    expect(body.modality_key['modality:shall-if-practicable']).toEqual(expect.any(String));

    for (const k of ['30(a)', '30(b)', '30(d)']) {
      expect(body.cited_paragraphs[k]).toBe(rulesJson.paragraphs[k].text);
    }
  });
});

describe('evaluate, signals: a trawler at anchor (colregs-engine#36)', () => {
  it('reports her displaced 30a/30b anchor lights in overridden, not excluded', async () => {
    const { isError, body: top } = await call(client, 'evaluate', {
      circumstances: { self: { fact: TRAWLER_ANCHORED } },
    });
    const body = top.signals;
    expect(isError).toBe(false);

    // Rule 26's fishing-vessel identification is an obligation that
    // outranks Rule 30's anchor lights for the same vessel: 30a/30b leave
    // composition via rel:overrides, not rel:excludes, and must still be
    // named -- silently dropping them (the bug this test pins) would leave
    // an MCP client believing no anchor-light rule ever applied at all.
    expect(body.overridden.length).toBeGreaterThan(0);
    expect(body.overridden.map((x: { id: string }) => x.id).sort()).toEqual([
      'rule:30a',
      'rule:30b',
    ]);
    for (const x of body.overridden) {
      expect(x).toEqual({
        id: expect.any(String),
        cite: expect.stringMatching(/^30\(/),
        by: { id: expect.any(String), cite: expect.stringMatching(/^26\(/) },
      });
    }
    // Both the displaced entries and their overrider are "applied" (their
    // predicates matched) -- overridden only says they left composition,
    // same contract as excluded/exempted.
    const appliedIds = body.applied.map((a: { id: string }) => a.id);
    const overriddenBy = new Set(body.overridden.map((x: { by: { id: string } }) => x.by.id));
    for (const id of overriddenBy) expect(appliedIds).toContain(id);
    for (const x of body.overridden) expect(appliedIds).toContain(x.id);

    // Neither displaced entry appears in any lawful display.
    for (const d of body.lawful_displays.options) {
      expect(d.entries.map((e: { id: string }) => e.id)).not.toContain('rule:30a');
      expect(d.entries.map((e: { id: string }) => e.id)).not.toContain('rule:30b');
    }

    // Overridden ids' and overriders' cites are resolvable, same contract
    // as exempted.
    for (const x of body.overridden) {
      expect(body.cited_paragraphs[x.cite]).toEqual(expect.any(String));
      expect(body.cited_paragraphs[x.by.cite]).toEqual(expect.any(String));
    }
  });
});

describe('evaluate, appraisal and indicated', () => {
  it('reads self on her own and each other vessel she knows of', async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: { fact: SLOOP },
        others: [
          { detected: { visual: true }, bearing_deg: 45, range_nm: 2, fact: FISHING_AGROUND },
        ],
      },
    });
    expect(isError).toBe(false);
    expect(body.appraisal.self.colregs.version).toEqual(expect.any(String));
    expect(body.appraisal.others).toHaveLength(1);
    expect(body.appraisal.others[0].restedOn).toBe('asserted');
    expect(body.indicated).toHaveLength(1);
  });
  it("takes self's detections keyed by the other's id, the same as inline", async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: { fact: SLOOP, detected: { fv: { radar: true } } },
        others: [{ id: 'fv', bearing_deg: 45, range_nm: 2, fact: FISHING_AGROUND }],
      },
    });
    expect(isError).toBe(false);
    expect(body.appraisal.others).toHaveLength(1);
  });
  it('an other whose detection is unsaid is appraised as neither in sight nor out of it', async () => {
    const appraise = async (other: Record<string, unknown>) => {
      const { isError, body } = await call(client, 'evaluate', {
        circumstances: { self: { fact: SLOOP }, others: [{ fact: SLOOP, ...other }] },
      });
      expect(isError).toBe(false);
      return body.appraisal.others[0];
    };
    const unsaid = await appraise({});
    expect(unsaid.restedOn).toBe('asserted');
    expect(unsaid.evaluation.applied).not.toContain('rule:11');
    expect(unsaid.evaluation.applied).not.toContain('rule:19a');
    const seen = await appraise({ detected: { visual: true } });
    expect(seen.evaluation.applied).toContain('rule:11');
    const radar = await appraise({ detected: { radar: true } });
    expect(radar.evaluation.applied).toContain('rule:19a');
  });
});

describe('evaluate, signals in restricted visibility', () => {
  it("names self's Rule 35 sound signal in applied, with its text, and not as a light", async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: { self: { fact: { ...SLOOP, 'fact:visibility': 'visibility:restricted' } } },
    });
    expect(isError).toBe(false);
    expect(body.signals.applied).toContainEqual({
      id: 'rule:35c',
      cite: '35(c)',
      modality: 'modality:shall',
    });
    expect(body.signals.cited_paragraphs['35(c)']).toEqual(expect.any(String));
    for (const o of body.signals.lawful_displays.options)
      for (const l of o.lights) expect(l.prescribed_by.id).not.toMatch(/^rule:35/);
  });
});

describe('evaluate, observed notes', () => {
  const greenLight = {
    self: {
      id: 'self',
      fact: { ...MOTOR, 'fact:visibility': 'visibility:good' },
      hist: { 'hist:was_overtaking': false },
      observed: [
        {
          means: 'visual',
          of: 'A',
          lights: ['light:sidelight_starboard'],
          bearing_rel_deg: 330,
        },
      ],
    },
    others: [
      {
        id: 'A',
        geo: { 'geo:rel_bearing_deg': 60, 'geo:risk_of_collision': true },
        hist: { 'hist:was_overtaking': false },
      },
    ],
  };

  it('a green light alone: both candidates reach the caller, with opposite roles for self', async () => {
    const { isError, body } = await call(client, 'evaluate', { circumstances: greenLight });
    expect(isError).toBe(false);
    const [other] = body.appraisal.others;
    expect(other.restedOn).toBe('indicated');
    expect(other.evaluation).toBeUndefined();
    const roles = Object.fromEntries(
      other.candidates.map(
        (c: {
          fact: Record<string, string>;
          evaluation: { roles: { self: { role: string }[] } };
        }) => [c.fact['fact:propulsion'], c.evaluation.roles.self.map((r) => r.role)],
      ),
    );
    expect(roles).toEqual({
      'propulsion:power': ['role:stand-on'],
      'propulsion:sail': ['role:give-way'],
    });
    expect(other.decides).toEqual(['others[0].fact.fact:propulsion']);

    const [indicated] = body.indicated;
    expect(indicated.inSight).toBe(true);
    expect(indicated.decides).toEqual(other.decides);
    const means = Object.fromEntries(
      indicated.couldBe.map((c: { fact: Record<string, string>; means: string[] }) => [
        c.fact['fact:propulsion'],
        c.means,
      ]),
    );
    expect(means).toEqual({ 'propulsion:power': [], 'propulsion:sail': ['visual'] });
  });

  it('a blast only taken for hers is read both ways, and whose it was decides', async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: {
          fact: { ...MOTOR, 'fact:visibility': 'visibility:restricted' },
          observed: [
            { means: 'radar', of: 'A', bearing_rel_deg: 40, range_nm: 3 },
            {
              means: 'sound',
              signal: [{ element: 'sound:prolonged_blast' }],
              bearing_rel_deg: { from_deg: 270, to_deg: 90 },
              of: 'A',
              inferred: true,
            },
          ],
        },
        others: [{ id: 'A' }],
      },
    });
    expect(isError).toBe(false);
    const [indicated] = body.indicated;
    expect(indicated.inSight).toBe(false);
    expect(indicated.couldBe.map((c: { means: string[] }) => c.means)).toEqual([
      ['radar'],
      ['sound'],
    ]);
    expect(indicated.decides).toEqual(['self.observed[1].of']);
  });

  it('accepts a note nobody owns, with no other vessel in the record', async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: {
          fact: SLOOP,
          observed: [{ means: 'sound', signal: [{ element: 'sound:prolonged_blast' }] }],
        },
      },
    });
    expect(isError).toBe(false);
    expect(body.indicated).toEqual([]);
  });

  it('refuses the old record of lights on the other vessel', async () => {
    const { self, others } = greenLight;
    const res = await client.callTool({
      name: 'evaluate',
      arguments: {
        circumstances: {
          self,
          others: [{ ...others[0], observed: { lights: ['light:sidelight_starboard'] } }],
        },
      },
    });
    expect(res.isError).toBe(true);
  });
});

// The evaluate description states each of these limits in words. One that
// fails here because the engine grew past it is a description to rewrite.
describe('evaluate, the limits its description states', () => {
  const couldBe = async (note: Record<string, unknown>) => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: { fact: MOTOR, observed: [{ of: 'A', ...note }] },
        others: [{ id: 'A' }],
      },
    });
    expect(isError).toBe(false);
    return body.indicated[0].couldBe.map((c: { fact: Record<string, string>; by: string[] }) => [
      c.fact['fact:propulsion'],
      c.fact['fact:position'],
      c.by,
    ]);
  };

  it('one all-round light, colour unsaid, matches the red over green of 25(c)', async () => {
    expect(await couldBe({ means: 'visual', lights: ['light:all_round'] })).toEqual([
      ['propulsion:sail', 'position:underway', ['rule:25c']],
    ]);
  });

  it('refuses a colour on a light rather than dropping it', async () => {
    const res = await client.callTool({
      name: 'evaluate',
      arguments: {
        circumstances: {
          self: {
            fact: MOTOR,
            observed: [
              { means: 'visual', of: 'A', lights: [{ light: 'light:all_round', color: 'white' }] },
            ],
          },
          others: [{ id: 'A' }],
        },
      },
    });
    expect(res.isError).toBe(true);
  });

  it('one prolonged and two short returns only the sailing vessel of 35(c)', async () => {
    const signal = [
      { element: 'sound:prolonged_blast' },
      { element: 'sound:short_blast', count: 2 },
    ];
    expect(await couldBe({ means: 'sound', signal })).toEqual([
      ['propulsion:sail', 'position:underway', ['rule:35c']],
    ]);
  });

  it('an anchored vessel is never a candidate, even on her own bell', async () => {
    expect(await couldBe({ means: 'sound', signal: [{ element: 'sound:bell_rapid' }] })).toEqual(
      [],
    );
  });

  it('both sidelights at once match nothing', async () => {
    expect(
      await couldBe({ means: 'visual', lights: ['light:masthead', 'light:sidelights'] }),
    ).toEqual([]);
  });

  it('a position in the shape the schema names reaches the engine, another shape does not', async () => {
    const at = (position: Record<string, number>) =>
      client.callTool({
        name: 'evaluate',
        arguments: {
          circumstances: { self: { fact: SLOOP, kin: { 'kin:position': position } } },
        },
      });
    expect((await at({ latitude: 48.5, longitude: -123.1 })).isError).toBeFalsy();
    expect((await at({ lat: 48.5, lon: -123.1 })).isError).toBe(true);
  });

  it("self's one history is read against every other vessel", async () => {
    const other = (id: string, bearing_deg: number, rel: number) => ({
      id,
      fact: MOTOR,
      detected: { visual: true },
      bearing_deg,
      geo: { 'geo:rel_bearing_deg': rel, 'geo:risk_of_collision': true, 'geo:tcpa_s': 600 },
      hist: { 'hist:was_overtaking': false },
    });
    // A ahead, self dead astern of her; B crossing from self's port bow.
    const againstB = async (was: boolean) => {
      const { isError, body } = await call(client, 'evaluate', {
        circumstances: {
          self: { fact: MOTOR, hist: { 'hist:was_overtaking': was } },
          others: [other('A', 0, 180), other('B', 300, 60)],
        },
      });
      expect(isError).toBe(false);
      return body.appraisal.others[1].evaluation.roles.self.map((r: { role: string }) => r.role);
    };
    expect(await againstB(true)).toEqual(['role:give-way']);
    expect(await againstB(false)).toEqual(['role:stand-on']);
  });

  const rolesOf = (o: {
    evaluation: { roles: { self: { role: string; by: string }[] } };
  }): string[] => o.evaluation.roles.self.map((r) => `${r.role} ${r.by}`);

  it("self's own relative bearing is read against every vessel without one", async () => {
    const other = (id: string, rel: number) => ({
      id,
      fact: MOTOR,
      detected: { visual: true },
      geo: { 'geo:rel_bearing_deg': rel, 'geo:risk_of_collision': true, 'geo:tcpa_s': 600 },
      hist: { 'hist:was_overtaking': false },
    });
    const run = async (own: Record<string, unknown>, a: object, b: object) => {
      const { isError, body } = await call(client, 'evaluate', {
        circumstances: {
          self: { fact: MOTOR, hist: { 'hist:was_overtaking': false }, ...own },
          others: [
            { ...other('A', 300), ...a },
            { ...other('B', 60), ...b },
          ],
        },
      });
      expect(isError).toBe(false);
      return body.appraisal.others.map(rolesOf);
    };
    const give = ['role:give-way rule:15a:keep_out_of_the_way'];
    const stand = ['role:stand-on rule:15a:keep_out_of_the_way'];
    const own = { geo: { 'geo:rel_bearing_deg': 60 } };
    expect(await run(own, {}, {})).toEqual([give, give]);
    expect(await run(own, { bearing_deg: 60 }, { bearing_deg: 300 })).toEqual([give, stand]);
  });

  it('no range or bearing is derived from a pair of positions', async () => {
    const hist = { 'hist:was_overtaking': false };
    const kin = (latitude: number) => ({
      'kin:position': { latitude, longitude: -123 },
      'kin:heading_deg': 0,
    });
    const run = async (bearing: { bearing_deg?: number }) => {
      const { isError, body } = await call(client, 'evaluate', {
        circumstances: {
          self: { fact: SLOOP, hist, kin: kin(48) },
          others: [
            {
              fact: MOTOR,
              detected: { visual: true },
              geo: { 'geo:risk_of_collision': true, 'geo:tcpa_s': 600 },
              hist,
              kin: kin(48.02),
              ...bearing,
            },
          ],
        },
      });
      expect(isError).toBe(false);
      return rolesOf(body.appraisal.others[0]);
    };
    expect(await run({})).toEqual(['role:stand-on rule:18a_iv']);
    expect(await run({ bearing_deg: 0 })).toEqual(['role:give-way rule:13a']);
  });

  it('crossing needs risk of collision stated, though 7(d)(i) reports it asserted', async () => {
    const hist = { 'hist:was_overtaking': false };
    const run = async (stated: { 'geo:risk_of_collision'?: boolean }) => {
      const { isError, body } = await call(client, 'evaluate', {
        circumstances: {
          self: { fact: MOTOR, hist },
          others: [
            {
              fact: MOTOR,
              detected: { visual: true },
              bearing_deg: 45,
              geo: {
                'geo:rel_bearing_deg': 300,
                'geo:tcpa_s': 600,
                'geo:cpa_m': 0,
                'geo:bearing_change_deg_min': 0,
                ...stated,
              },
              hist,
            },
          ],
        },
      });
      expect(isError).toBe(false);
      const [o] = body.appraisal.others;
      expect(o.evaluation.risk_of_collision.asserted).toBe(true);
      return rolesOf(o);
    };
    expect(await run({})).toEqual([]);
    expect(await run({ 'geo:risk_of_collision': true })).toEqual([
      'role:give-way rule:15a:keep_out_of_the_way',
    ]);
  });

  // Self under sail, dead astern of a power-driven vessel and closing.
  const astern = async (
    was: { self?: boolean; other?: boolean },
    tcpa?: number,
    herBearing: number | null = 180,
  ): Promise<string[]> => {
    const hist = (b?: boolean) => (b === undefined ? {} : { hist: { 'hist:was_overtaking': b } });
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: {
        self: { fact: SLOOP, ...hist(was.self) },
        others: [
          {
            fact: MOTOR,
            detected: { visual: true },
            bearing_deg: 0,
            geo: {
              ...(herBearing === null ? {} : { 'geo:rel_bearing_deg': herBearing }),
              'geo:risk_of_collision': true,
              ...(tcpa === undefined ? {} : { 'geo:tcpa_s': tcpa }),
            },
            ...hist(was.other),
          },
        ],
      },
    });
    expect(isError).toBe(false);
    return body.appraisal.others[0].evaluation.roles.self.map(
      (r: { role: string; by: string }) => `${r.role} ${r.by}`,
    );
  };

  it('overtaking is read from geometry once tcpa and both histories are given', async () => {
    expect(await astern({ self: false, other: false }, 600)).toEqual(['role:give-way rule:13a']);
  });

  it('overtaking is hidden when her bearing of self is left out', async () => {
    expect(await astern({ self: false, other: false }, 600, null)).toEqual([
      'role:stand-on rule:18a_iv',
    ]);
  });

  it('overtaking is read from history alone', async () => {
    expect(await astern({ self: true })).toEqual(['role:give-way rule:13a']);
  });

  it('no role without the history, the wrong one when tcpa or her history is missing', async () => {
    expect(await astern({})).toEqual([]);
    expect(await astern({ self: false, other: false })).toEqual(['role:stand-on rule:18a_iv']);
    expect(await astern({ self: false }, 600)).toEqual(['role:stand-on rule:18a_iv']);
  });
});

describe('rule_text', () => {
  it('returns verbatim paragraph text with its source', async () => {
    const { isError, body } = await call(client, 'rule_text', { cite: '25(b)' });
    expect(isError).toBe(false);
    expect(body.colregs.version).toEqual(expect.any(String));
    expect(body.source.source_url).toEqual(expect.stringMatching(/^https:/));
    expect(body.paragraphs).toEqual([
      {
        cite: '25(b)',
        rule: '25',
        rule_title: expect.any(String),
        jurisdiction: 'intl',
        text: rulesJson.paragraphs['25(b)'].text,
      },
    ]);
  });
  it('expands a rule number and a range', async () => {
    const whole = await call(client, 'rule_text', { cite: '25' });
    expect(whole.body.paragraphs.map((p: { cite: string }) => p.cite)).toContain('25(d)(ii)');
    const range = await call(client, 'rule_text', { cite: '24(a)(ii)-(iv)' });
    expect(range.body.paragraphs.map((p: { cite: string }) => p.cite)).toEqual([
      '24(a)(ii)',
      '24(a)(iii)',
      '24(a)(iv)',
    ]);
  });
  it('lists the recorded gaps of a bare rule number', async () => {
    // Planted, so the test holds when colregs fills or adds real gaps.
    rules.gaps.push({ path: '25(z)', reason: 'planted' });
    try {
      const whole = await call(client, 'rule_text', { cite: '25' });
      expect(whole.body.gaps).toContainEqual({ cite: '25(z)', reason: 'planted' });
      // Only the rule asked for, and nothing on a single paragraph.
      const other = await call(client, 'rule_text', { cite: '2' });
      expect(other.body.gaps ?? []).not.toContainEqual({ cite: '25(z)', reason: 'planted' });
      const one = await call(client, 'rule_text', { cite: '25(b)' });
      expect(one.body.gaps).toBeUndefined();
    } finally {
      rules.gaps.pop();
    }
  });
  it('lists the recorded gaps a range covers, with or without any text', async () => {
    const planted = { path: '24(a)(v)', reason: 'planted' };
    rules.gaps.push(planted);
    try {
      const part = await call(client, 'rule_text', { cite: '24(a)(iv)-(v)' });
      expect(part.body.gaps).toContainEqual({ cite: planted.path, reason: 'planted' });
      planted.path = '25(ix)';
      const none = await call(client, 'rule_text', { cite: '25(ix)-(x)' });
      expect(none.isError).toBe(true);
      expect(none.body.gaps).toEqual([{ cite: '25(ix)', reason: 'planted' }]);
    } finally {
      rules.gaps.pop();
    }
  });
  it("fails visibly on an unknown cite and names the rule's real cites", async () => {
    const { isError, body } = await call(client, 'rule_text', { cite: '25(z)' });
    expect(isError).toBe(true);
    expect(body.known_cites_for_rule).toContain('25(a)');
  });
});

describe('light', () => {
  it('returns the verbatim definition, prefix optional', async () => {
    const a = await call(client, 'light', { id: 'light:sidelights' });
    const b = await call(client, 'light', { id: 'sidelights' });
    expect(a.isError).toBe(false);
    expect(a.body).toEqual(b.body);
    expect(a.body.definition.cite).toBe('21(b)');
    expect(a.body.bearing_convention.zero).toBe('right ahead');
  });
  it('fails visibly on an unknown id', async () => {
    const { isError, body } = await call(client, 'light', { id: 'searchlight' });
    expect(isError).toBe(true);
    expect(body.known_ids).toContain('light:masthead');
  });
});

describe('inputs', () => {
  it('rejects a fact outside colregs vocabulary rather than answering', async () => {
    const res = await client.callTool({
      name: 'evaluate',
      arguments: { circumstances: { self: { fact: { propulsion: 'sail' } } } },
    });
    expect(res.isError).toBe(true);
  });
  it('rejects a value the engine does not know', async () => {
    const res = await client.callTool({
      name: 'evaluate',
      arguments: {
        circumstances: { self: { fact: { ...SLOOP, 'fact:activity': 'activity:racing' } } },
      },
    });
    expect(res.isError).toBe(true);
  });
  it('an empty record is a vessel that shows nothing: one empty display, not an error', async () => {
    const { isError, body } = await call(client, 'evaluate', {
      circumstances: { self: { fact: {} } },
    });
    expect(isError).toBe(false);
    expect(body.signals.lawful_displays).toEqual({
      count: 1,
      relation: 'exactly_one',
      options: [{ option: 1, of: 1, chosen: [], entries: [], lights: [] }],
    });
    expect(body.signals.cited_paragraphs).toEqual({});
  });
});

describe('the not-for-navigation warning reaches every surface', () => {
  it("the server's instructions carry it, for clients that show no tool description", () => {
    const instructions = client.getInstructions() ?? '';
    expect(instructions).toContain('Not for navigation.');
    expect(instructions).toContain('Part C lights only');
    expect(instructions).toContain('pre-release colregs data');
  });
  it('every response body carries it, success and error alike', async () => {
    const ok = await call(client, 'evaluate', { circumstances: { self: { fact: SLOOP } } });
    expect(ok.isError).toBe(false);
    expect(ok.body.warning).toContain('Not for navigation.');
    expect(Object.keys(ok.body)[0]).toBe('warning');
    expect((ok.structured as { warning: string }).warning).toContain('Not for navigation.');

    const bad = await call(client, 'rule_text', { cite: 'not-a-cite' });
    expect(bad.isError).toBe(true);
    expect(bad.body.warning).toContain('Not for navigation.');
  });
  it('the published package description carries it, for npm and the registries', () => {
    const pkg = require('../package.json') as { description: string };
    expect(pkg.description).toContain('Not for navigation.');
  });
  it('the .mcpb bundle manifest carries it, verbatim from package.json', () => {
    const pkg = require('../package.json') as { description: string };
    const manifest = require('../manifest.json') as { description: string };
    expect(manifest.description).toBe(pkg.description);
  });
});

describe('Claude plugin', () => {
  // release-please bumps plugin.json; .github/workflows/release-sync.yml
  // sets the npx pin. This catches either one falling behind.
  it('pins the server at the package version', () => {
    const pkg = require('../package.json') as { version: string };
    const plugin = require('../plugin/.claude-plugin/plugin.json') as { version: string };
    const mcp = require('../plugin/.mcp.json') as {
      mcpServers: { colregs: { args: string[] } };
    };
    expect(plugin.version).toBe(pkg.version);
    expect(mcp.mcpServers.colregs.args).toContain(`colregs-mcp@${pkg.version}`);
  });
});

describe('tool descriptions', () => {
  it('every tool carries the not-for-navigation line and coverage limits', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['evaluate', 'light', 'rule_text']);
    for (const t of tools) {
      expect(t.description).toContain('Not for navigation.');
      expect(t.description).toContain('Part C lights only');
      expect(t.description).toContain('pre-release colregs data');
    }
    const ev = tools.find((t) => t.name === 'evaluate')!;
    expect(ev.description).toContain('has no equipment fact');
    expect(ev.description).toContain('every option is equally lawful');
    // Claude Code cuts a longer description sent up front, limits and coverage with it.
    expect(ev.description!.length).toBeLessThanOrEqual(4096);
    type Obj = {
      properties: Record<string, Obj>;
      items: Obj;
      allOf?: { $ref: string }[];
      definitions: Record<string, Obj>;
    };
    const schema = ev.inputSchema as unknown as Obj;
    const circ = schema.properties.circumstances.properties;
    const selfRef = circ.self.properties.fact.allOf?.[0].$ref;
    const otherRef = circ.others.items.properties.fact.allOf?.[0].$ref;
    expect(selfRef).toBe('#/definitions/FactRecord');
    expect(otherRef).toBe(selfRef);
    const props = schema.definitions.FactRecord.properties;
    expect(Object.keys(props)).toContain('fact:length_m');
    expect(Object.keys(props)).not.toContain('fact:rule18_class');
  });

  it('names every situation key the engine reads, on the vessel that carries it', async () => {
    const { tools } = await client.listTools();
    const ev = tools.find((t) => t.name === 'evaluate')!;
    type Node = { properties: Record<string, Node>; items: Node; allOf?: { $ref: string }[] };
    const schema = ev.inputSchema as unknown as Node & { definitions: Record<string, Node> };
    const keys = (n: Node): string[] => {
      const ref = n.allOf?.[0].$ref.split('/').pop();
      return Object.keys((ref ? schema.definitions[ref] : n).properties);
    };
    const { self, others, conditions } = schema.properties.circumstances.properties;
    const { situation } = require('colregs/data/facts.json');
    const named = (o: object) => Object.keys(o).filter((k) => k.includes(':'));
    for (const v of [self.properties, others.items.properties]) {
      expect(keys(v.hist)).toEqual(named(situation.history));
      expect(keys(v.kin)).toEqual(named(situation.kinematics));
      expect(keys(v.act)).toEqual(named(situation.acts));
    }
    expect(keys(self.properties.geo)).toEqual(named(situation.geometry.directional));
    expect(keys(others.items.properties.geo)).toEqual(
      [...named(situation.geometry.directional), ...named(situation.geometry.symmetric)].filter(
        (k) => k !== 'geo:in_sight' && k !== 'geo:range_m',
      ),
    );
    expect(keys(conditions)).toEqual(named(situation.environment));
  });

  it('emits the fact-record vocabulary once, not once per vessel', async () => {
    const { tools } = await client.listTools();
    const ev = tools.find((t) => t.name === 'evaluate')!;
    const text = JSON.stringify(ev.inputSchema);
    expect(text.split('"fact:length_m"').length - 1).toBe(1);
  });
});
