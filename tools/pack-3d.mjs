// Dev only: `node tools/pack-3d.mjs` (nothing to install). Never loaded by the app.
//
// Builds Kindlekeep's 3D assets from the KayKit packs unzipped in art-packs/
// (git-ignored; CC0, by Kay Lousberg, kaylousberg.com) into assets/3d/game/:
//
//   kit.glb        every building, wall, tree, rock and prop the keep uses, in
//                  one file: one node per model (named by its key below), all
//                  sharing the pack's one texture and one material
//   anims.glb      the animation clips the people use, on the 23 bones of the
//                  Medium rig: no meshes (the packs ship each set of clips with
//                  a mannequin; that's most of their weight)
//   <Hero>.glb     the Adventurers characters, copied as they are
//
// Add a model: put its file in KIT, re-run, commit assets/3d/game.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKS = path.join(ROOT, 'art-packs');
const OUT = path.join(ROOT, 'assets', '3d', 'game');
const HEX = path.join(PACKS, 'KayKit_Medieval_Hexagon_Pack_1.0_FREE', 'Assets', 'gltf');
const ADV = path.join(PACKS, 'KayKit_Adventurers_2.0_FREE');
const ANIM = path.join(PACKS, 'KayKit_Character_Animations_1.1', 'Animations', 'gltf', 'Rig_Medium');

/** key -> file under the hexagon pack's gltf folder */
const KIT = {};
const add = (dir, names) => { for (const n of names) KIT[n.replace(/_blue$/, '')] = `${dir}/${n}.gltf`; };
add('buildings/blue', ['building_castle_blue', 'building_tower_A_blue', 'building_tower_B_blue', 'building_tower_base_blue',
  'building_tower_catapult_blue', 'building_archeryrange_blue', 'building_barracks_blue', 'building_blacksmith_blue',
  'building_church_blue', 'building_home_A_blue', 'building_home_B_blue', 'building_lumbermill_blue', 'building_market_blue',
  'building_mine_blue', 'building_tavern_blue', 'building_well_blue', 'building_windmill_blue', 'building_watermill_blue']);
add('buildings/neutral', ['building_scaffolding', 'building_stage_A', 'building_stage_B', 'building_stage_C', 'building_destroyed',
  'building_dirt', 'building_grain', 'building_bridge_A', 'wall_straight', 'wall_corner_A_outside', 'fence_wood_straight',
  'fence_stone_straight']);
add('decoration/nature', ['tree_single_A', 'tree_single_B', 'tree_single_A_cut', 'tree_single_B_cut', 'trees_A_small', 'trees_A_medium',
  'trees_A_large', 'trees_B_small', 'trees_B_medium', 'trees_B_large', 'trees_A_cut', 'trees_B_cut', 'rock_single_A', 'rock_single_B',
  'rock_single_C', 'rock_single_D', 'rock_single_E', 'hill_single_A', 'hill_single_B', 'hill_single_C', 'hills_A_trees',
  'hills_B_trees', 'mountain_A_grass_trees', 'mountain_B_grass_trees', 'mountain_C_grass', 'cloud_small', 'cloud_big',
  'waterlily_A', 'waterplant_A', 'waterplant_B']);
add('decoration/props', ['barrel', 'crate_A_big', 'crate_B_small', 'crate_long_empty', 'sack', 'wheelbarrow', 'resource_lumber',
  'resource_stone', 'flag_blue', 'flag_red', 'tent', 'weaponrack', 'target', 'bucket_water', 'bucket_arrows', 'ladder', 'pallet']);

const CHARACTERS = ['Knight', 'Barbarian', 'Mage', 'Ranger', 'Rogue', 'Rogue_Hooded'];

/** clip name -> animation file it comes from */
const CLIPS = {
  General: ['Idle_A', 'Idle_B', 'Interact', 'PickUp', 'Use_Item', 'Hit_A', 'Death_A', 'Throw'],
  MovementBasic: ['Walking_A', 'Walking_B', 'Running_A'],
  Simulation: ['Cheering', 'Waving', 'Sit_Chair_Down', 'Sit_Chair_Idle', 'Sit_Floor_Down', 'Sit_Floor_Idle', 'Lie_Idle', 'Push_Ups'],
  Tools: ['Hammering', 'Working_A', 'Digging', 'Chopping', 'Pickaxing', 'Holding_A', 'Sawing'],
};

/* ---------------------------------------------------------------- glTF -- */

function readGltf(file) {
  const raw = fs.readFileSync(file);
  if (file.endsWith('.glb')) {
    const jsonLen = raw.readUInt32LE(12);
    const json = JSON.parse(raw.subarray(20, 20 + jsonLen).toString('utf8'));
    const binStart = 20 + jsonLen + 8;
    return { json, bin: raw.subarray(binStart, binStart + raw.readUInt32LE(20 + jsonLen)) };
  }
  const json = JSON.parse(raw.toString('utf8'));
  const bin = fs.readFileSync(path.join(path.dirname(file), json.buffers[0].uri));
  return { json, bin };
}

function writeGlb(file, json, chunks) {
  const pad = (b, fill) => { const n = (4 - (b.length % 4)) % 4; return n ? Buffer.concat([b, Buffer.alloc(n, fill)]) : b; };
  const bin = pad(Buffer.concat(chunks), 0);
  json.buffers = [{ byteLength: bin.length }];
  const js = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  fs.writeFileSync(file, Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(bin.length, 0x004e4942), bin]));
  return 12 + 16 + js.length + bin.length;
}

/** A growing binary buffer: appends a byte range 4-aligned, returns its offset. */
function sink() {
  const chunks = [];
  let size = 0;
  return {
    chunks,
    push(buf) {
      const pad = (4 - (size % 4)) % 4;
      if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
      const at = size;
      chunks.push(Buffer.from(buf));
      size += buf.length;
      return at;
    },
  };
}

/* ----------------------------------------------------------------- kit -- */

function packKit() {
  const out = { asset: { version: '2.0', generator: 'Streak pack-3d' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], materials: [], textures: [], images: [], samplers: [] };
  const bin = sink();
  const materialByName = new Map();
  let imageDone = false;
  for (const [key, rel] of Object.entries(KIT)) {
    const { json, bin: src } = readGltf(path.join(HEX, rel));
    // the whole binary of the source goes in once; its views move by `base`
    const base = bin.push(src);
    const view0 = out.bufferViews.length;
    for (const v of json.bufferViews) out.bufferViews.push({ ...v, buffer: 0, byteOffset: (v.byteOffset ?? 0) + base });
    const acc0 = out.accessors.length;
    for (const a of json.accessors) out.accessors.push({ ...a, bufferView: a.bufferView + view0 });
    // materials by name: every hex model shares the pack's one texture
    const matMap = (json.materials ?? []).map((m) => {
      if (materialByName.has(m.name)) return materialByName.get(m.name);
      const tex = m.pbrMetallicRoughness?.baseColorTexture;
      const copy = JSON.parse(JSON.stringify(m));
      if (tex) {
        if (!imageDone) {
          const png = fs.readFileSync(path.join(path.dirname(path.join(HEX, rel)), json.images[json.textures[tex.index].source].uri));
          out.bufferViews.push({ buffer: 0, byteOffset: bin.push(png), byteLength: png.length });
          out.images.push({ bufferView: out.bufferViews.length - 1, mimeType: 'image/png' });
          out.samplers.push(json.samplers?.[json.textures[tex.index].sampler ?? 0] ?? {});
          out.textures.push({ source: 0, sampler: 0 });
          imageDone = true;
        }
        copy.pbrMetallicRoughness.baseColorTexture = { index: 0 };
      }
      out.materials.push(copy);
      materialByName.set(m.name, out.materials.length - 1);
      return out.materials.length - 1;
    });
    const mesh0 = out.meshes.length;
    for (const m of json.meshes) {
      out.meshes.push({
        name: m.name,
        primitives: m.primitives.map((p) => ({
          ...p,
          attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, v + acc0])),
          indices: p.indices !== undefined ? p.indices + acc0 : undefined,
          material: p.material !== undefined ? matMap[p.material] : undefined,
        })),
      });
    }
    const node0 = out.nodes.length;
    for (const n of json.nodes) {
      const c = { ...n };
      if (n.mesh !== undefined) c.mesh = n.mesh + mesh0;
      if (n.children) c.children = n.children.map((i) => i + node0);
      out.nodes.push(c);
    }
    out.nodes.push({ name: key, children: json.scenes[json.scene ?? 0].nodes.map((i) => i + node0) });
    out.scenes[0].nodes.push(out.nodes.length - 1);
  }
  const size = writeGlb(path.join(OUT, 'kit.glb'), out, bin.chunks);
  console.log(`kit.glb: ${Object.keys(KIT).length} models, ${(size / 1024).toFixed(0)} kB`);
}

/* --------------------------------------------------------------- anims -- */

function packAnims() {
  const out = { asset: { version: '2.0', generator: 'Streak pack-3d' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], accessors: [], bufferViews: [], animations: [] };
  const bin = sink();
  let names = null;
  for (const [file, clips] of Object.entries(CLIPS)) {
    const { json, bin: src } = readGltf(path.join(ANIM, `Rig_Medium_${file}.glb`));
    // the skeleton once (bones only, no meshes or skins), from the first file
    if (!names) {
      names = new Map();
      const skip = new Set(json.nodes.map((n, i) => (n.mesh !== undefined ? i : -1)).filter((i) => i >= 0));
      const keep = json.nodes.map((n, i) => i).filter((i) => !skip.has(i));
      const remap = new Map(keep.map((i, k) => [i, k]));
      for (const i of keep) {
        const n = json.nodes[i];
        const c = { name: n.name };
        for (const f of ['translation', 'rotation', 'scale']) if (n[f]) c[f] = n[f];
        const kids = (n.children ?? []).filter((x) => remap.has(x)).map((x) => remap.get(x));
        if (kids.length) c.children = kids;
        out.nodes.push(c);
        names.set(n.name, remap.get(i));
      }
      const childSet = new Set(out.nodes.flatMap((n) => n.children ?? []));
      out.scenes[0].nodes = out.nodes.map((n, i) => i).filter((i) => !childSet.has(i));
    }
    for (const want of clips) {
      const a = json.animations.find((x) => x.name === want);
      if (!a) throw new Error(`no clip ${want} in ${file}`);
      const samplers = a.samplers.map((s) => {
        const copy = (idx) => {
          const acc = json.accessors[idx];
          const v = json.bufferViews[acc.bufferView];
          const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type] * 4 * acc.count;
          const start = (v.byteOffset ?? 0) + (acc.byteOffset ?? 0);
          out.bufferViews.push({ buffer: 0, byteOffset: bin.push(src.subarray(start, start + size)), byteLength: size });
          out.accessors.push({ ...acc, bufferView: out.bufferViews.length - 1, byteOffset: 0 });
          return out.accessors.length - 1;
        };
        return { input: copy(s.input), output: copy(s.output), interpolation: s.interpolation };
      });
      const channels = a.channels
        .filter((ch) => names.has(json.nodes[ch.target.node].name))
        .map((ch) => ({ sampler: ch.sampler, target: { node: names.get(json.nodes[ch.target.node].name), path: ch.target.path } }));
      out.animations.push({ name: want, samplers, channels });
    }
  }
  const size = writeGlb(path.join(OUT, 'anims.glb'), out, bin.chunks);
  console.log(`anims.glb: ${out.animations.length} clips, ${(size / 1024).toFixed(0)} kB`);
}

/* ---------------------------------------------------------- characters -- */

function copyCharacters() {
  for (const c of CHARACTERS) {
    fs.copyFileSync(path.join(ADV, 'Characters', 'gltf', `${c}.glb`), path.join(OUT, `${c}.glb`));
  }
  console.log(`characters: ${CHARACTERS.join(', ')}`);
}

fs.mkdirSync(OUT, { recursive: true });
packKit();
packAnims();
copyCharacters();
