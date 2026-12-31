'use strict';
// Composite mapper file format, as documented by VenoMKO/TMM. No package rebuilding.
const KEY = Buffer.from('GeneratePackageMapper');
const PERM = [12,6,9,4,3,14,1,10,13,2,7,15,0,8,5,11];
function permute(input) {
  const out = Buffer.from(input);
  for (let p = 0; p + 16 <= input.length; p += 16)
    for (let i = 0; i < 16; i++) out[p+i] = input[p+PERM[i]];
  return out;
}
function swapOdd(buffer) {
  for (let a = 1, b = buffer.length-1, n = Math.floor((Math.floor(buffer.length/2)+1)/2); n > 0; n--, a+=2, b-=2) {
    const tmp = buffer[a]; buffer[a] = buffer[b]; buffer[b] = tmp;
  }
}
function decode(input) {
  const out = permute(input); swapOdd(out);
  for (let i = 0; i < out.length; i++) out[i] ^= KEY[i % KEY.length];
  return out;
}
function encode(input) {
  const out = Buffer.from(input);
  for (let i = 0; i < out.length; i++) out[i] ^= KEY[i % KEY.length];
  swapOdd(out); return permute(out);
}
function parse(bytes) {
  const text = decode(bytes).toString('latin1'), groups = [], rows = new Map(), duplicates = new Set();
  let position = 0, entryCount = 0;
  while (position < text.length) {
    const question = text.indexOf('?', position), end = text.indexOf('!', position);
    if (question < position || end < question) throw Error('Unsupported composite mapper structure.');
    const filename = text.slice(position, question), records = text.slice(question+1, end).split('|');
    if (!/^[a-zA-Z0-9_-]+$/.test(filename) || records.pop() !== '') throw Error('Unsupported mapper group.');
    const group = { filename, records: [], raw: text.slice(position, end+1) };
    for (const raw of records) {
      const fields = raw.split(',');
      if (fields.length !== 5 || fields[4] !== '' || !/^\d+$/.test(fields[2]) || !/^\d+$/.test(fields[3])) throw Error('Unsupported mapper entry.');
      const row = { filename, target: fields[0], name: fields[1], offset: Number(fields[2]), size: Number(fields[3]), raw };
      if (!row.target || !row.name || !Number.isSafeInteger(row.offset+row.size)) throw Error('Invalid mapper entry: '+row.target);
      // Existing non-voice duplicates must be preserved, never normalized away.
      if(rows.has(row.target)) duplicates.add(row.target); else rows.set(row.target,row);
      group.records.push(row);entryCount++;
    }
    groups.push(group); position = end+1;
  }
  return { groups, rows, duplicates, entryCount };
}
function equalRow(a, b) {
  return a && b && ['filename','target','name','offset','size'].every(k => a[k] === b[k]);
}
function assertUniqueGroups(data) {
  const names=new Set();
  for(const group of data.groups) {
    const key=group.filename.toLowerCase();
    if(names.has(key)) throw Error('Duplicate composite package group: '+group.filename);
    names.add(key);
  }
}
function references(data, filename) {
  // Empty groups also retain ownership of their Windows filename.
  return data.groups.some(group=>group.filename.toLowerCase()===filename.toLowerCase());
}
// For a new destination, only the reviewed routes move. Validate every
// record, keeping other records as exact text spans instead of building two
// full object graphs. Identical unrelated targets can occur in several groups.
function scanRoutes(bytes, routes, vacant) {
  return scanText(decode(bytes).toString('latin1'), routes, vacant);
}
function scanText(text, routes, vacant) {
  const names = new Set(), found = new Set(), rest = [];
  const record = /([^,|!]+),([^,|!]+),([0-9]+),([0-9]+),[|]/y;
  let position = 0, count = 0;
  while (position < text.length) {
    const question = text.indexOf('?', position), end = text.indexOf('!', position);
    if (question < position || end < question) throw Error('Unsupported composite mapper structure.');
    const filename = text.slice(position, question), key = filename.toLowerCase();
    if (!/^[a-zA-Z0-9_-]+$/.test(filename)) throw Error('Unsupported mapper group.');
    if (names.has(key)) throw Error('Duplicate composite package group: '+filename);
    names.add(key);
    if (key === vacant) throw Error('Voice container is still referenced by a mapper group.');
    let cursor = question+1, keep = cursor, retained = 0;
    const pieces = [];
    while (cursor < end) {
      record.lastIndex = cursor;
      const match = record.exec(text);
      if (!match || record.lastIndex > end) throw Error('Unsupported mapper entry.');
      const target = match[1], offset = Number(match[3]), size = Number(match[4]);
      if (!Number.isSafeInteger(offset+size)) throw Error('Invalid mapper entry: '+target);
      const row = routes.get(target);
      if (row) {
        if (found.has(target) || !equalRow(row,{filename,target,name:match[2],offset,size}))
          throw Error('Voice mapping differs from the reviewed client: '+target);
        found.add(target);
        pieces.push(text.slice(keep,cursor));
        keep = record.lastIndex;
      } else retained++;
      count++;
      cursor = record.lastIndex;
    }
    if (!pieces.length) rest.push(text.slice(position,end+1));
    else if (retained) rest.push(filename+'?'+pieces.join('')+text.slice(keep,end)+'!');
    position = end+1;
  }
  if (found.size !== routes.size) throw Error('Voice mapping differs from the reviewed client: missing route.');
  return { rest:rest.join(''), count };
}
function serializeGroup(desired,container) {
  return container+'?'+desired.map(r=>[r.target,r.name,r.offset,r.size,''].join(',')+'|').join('')+'!';
}
// A different Toolbox may have installed the selected voice on a newer patch.
// Verify the one canonical appended group and every retained record in one scan.
function matchesInstalledGroup(bytes,desired,container) {
  const text=decode(bytes).toString('latin1'), group=serializeGroup(desired,container);
  if (!text.endsWith(group)) return false;
  const wanted=new Map(desired.map(row=>[row.target,row]));
  if (!wanted.size || wanted.size!==desired.length) throw Error('Invalid shared voice routes.');
  return scanText(text,wanted).rest+group===text;
}
function replaceIntoUnusedGroup(bytes, expected, desired, container) {
  if (expected.length && expected.length === desired.length && desired.every(row=>row.filename===container)) {
    const old = new Map(expected.map(row=>[row.target,row]));
    const wanted = new Map(desired.map(row=>[row.target,row]));
    if (old.size !== expected.length || wanted.size !== desired.length) throw Error('Duplicate replacement target.');
    if (!/^[a-zA-Z0-9_-]+$/.test(container)) throw Error('Invalid replacement route.');
    for (const row of desired) {
      if (!old.has(row.target) || !Number.isSafeInteger(row.offset) || row.offset<0 ||
          !Number.isSafeInteger(row.size) || row.size<=0) throw Error('Invalid replacement route.');
    }
    const input = scanRoutes(bytes,old,container.toLowerCase());
    const group = serializeGroup(desired,container);
    const result = encode(Buffer.from(input.rest+group,'latin1'));
    // The input scan validated every retained record and excluded this group.
    // Verify the entire decoded prefix exactly, then parse only the new group.
    const decoded = decode(result).toString('latin1');
    if (!decoded.startsWith(input.rest)) throw Error('Unintended mapper change.');
    const output = scanText(decoded.slice(input.rest.length),wanted);
    if (output.count !== wanted.size || output.rest !== '') throw Error('Unintended mapper change.');
    return result;
  }
  const data = parse(bytes);
  assertUniqueGroups(data);
  if (references(data, container)) throw Error('Voice container is still referenced by a mapper group.');
  return replaceParsed(data, expected, desired);
}
function replace(bytes, expected, desired) {
  const data = parse(bytes);
  assertUniqueGroups(data);
  return replaceParsed(data, expected, desired);
}
function replaceParsed(data, expected, desired) {
  if (!expected.length || expected.length !== desired.length) throw Error('Invalid replacement set.');
  const wanted = new Map(desired.map(r => [r.target, r])), old = new Map(expected.map(r => [r.target, r]));
  if (wanted.size !== desired.length || old.size !== expected.length) throw Error('Duplicate replacement target.');
  for (const row of expected) {
    if (data.duplicates.has(row.target) || !wanted.has(row.target) || !equalRow(data.rows.get(row.target), row)) throw Error('Voice mapping differs from the reviewed client: ' + row.target);
  }
  // A package filename must have exactly one group. Keep unrelated duplicate
  // targets intact, but reject a structurally ambiguous table before editing it.
  const newGroups = new Map();
  for (const row of desired) {
    if (!/^[a-zA-Z0-9_-]+$/.test(row.filename) || !Number.isSafeInteger(row.offset) || row.offset < 0 || !Number.isSafeInteger(row.size) || row.size <= 0) throw Error('Invalid replacement route.');
    if (!newGroups.has(row.filename)) newGroups.set(row.filename, []);
    newGroups.get(row.filename).push(row);
  }
  const serialize = row => [row.target,row.name,row.offset,row.size,''].join(',')+'|';
  const output = [];
  for (const group of data.groups) {
    const remaining = group.records.filter(r => !wanted.has(r.target));
    const incoming = newGroups.get(group.filename) || [];
    newGroups.delete(group.filename);
    if (remaining.length === group.records.length && !incoming.length) output.push(group.raw);
    else if (remaining.length || incoming.length)
      output.push(group.filename+'?'+remaining.map(r=>r.raw+'|').join('')+incoming.map(serialize).join('')+'!');
  }
  for (const [filename, rows] of newGroups) output.push(filename+'?'+rows.map(serialize).join('')+'!');
  const result = encode(Buffer.from(output.join(''), 'latin1')), check = parse(result);
  assertUniqueGroups(check);
  if (check.rows.size !== data.rows.size || check.entryCount !== data.entryCount) throw Error('Mapper entry count changed.');
  for (const [key, row] of data.rows) if (!equalRow(check.rows.get(key), wanted.get(key) || row)) throw Error('Unintended mapper change: '+key);
  return result;
}
module.exports = { decode, encode, parse, replace, replaceIntoUnusedGroup, matchesInstalledGroup, equalRow, assertUniqueGroups, references };
