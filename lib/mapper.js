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
function replaceIntoUnusedGroup(bytes, expected, desired, container) {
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
module.exports = { decode, encode, parse, replace, replaceIntoUnusedGroup, equalRow, assertUniqueGroups, references };
