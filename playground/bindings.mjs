// These four fields alone are passed to the host or exported as a type reference.
export function pinOf({ id, version, digest, manifestDigest }) {
  return { id, version, digest, manifestDigest };
}

export function pinKey(release) {
  return JSON.stringify(pinOf(release));
}

const reserved = new Set((
  'arguments eval await break case catch class const continue debugger default delete do else enum ' +
  'export extends false finally for function if implements import in instanceof interface let new null ' +
  'package private protected public return static super switch this throw true try typeof var void ' +
  'while with yield Object undefined Infinity NaN __proto__'
).split(' '));

export function aliasProblem(name, taken = []) {
  if (!/^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(name) || name.length > 96)
    return 'Use a JavaScript identifier up to 96 characters. Start with a letter, _ or $.';
  if (reserved.has(name)) return 'Choose a name that isn’t reserved by JavaScript or the exporter.';
  if (taken.includes(name)) return 'This alias already belongs to another release.';
  return '';
}

export function shortId(item, packages) {
  const id = item.id.slice(7);
  let n = 8;
  while (n < id.length && packages.some(p => p.id !== item.id && p.id.slice(7, n + 7) === id.slice(0, n)))
    n += 4;
  return id.slice(0, n);
}

function stem(name) {
  let slug = name.trim().replace(/[^A-Za-z0-9_$]+([a-zA-Z0-9_$]?)/g, (_, c) => c.toUpperCase());
  slug = slug.slice(0, 42) || 'type';
  if (/^\d/.test(slug)) slug = '_' + slug;
  return reserved.has(slug) ? slug + 'Type' : slug;
}

// Never use an alias or a package name as a registry key. A new release may
// share both the signed name and the semantic version with another publisher.
export function assignAliases(packages, saved = {}) {
  const aliases = new Map();
  const ordered = [...packages].sort((a, b) => pinKey(a) < pinKey(b) ? -1 : 1);
  const taken = [];
  const keep = (p, name) => { aliases.set(pinKey(p), name); taken.push(name); };
  for (const p of ordered) {
    const name = saved?.[pinKey(p)];
    if (typeof name === 'string' && !aliasProblem(name, taken)) keep(p, name);
  }
  for (const p of ordered) {
    if (aliases.has(pinKey(p))) continue;
    const base = stem(p.name);
    const siblings = ordered.filter(other => stem(other.name) === base);
    let name = base;
    if (siblings.some(other => other.id !== p.id) || taken.includes(base)) name += '_' + shortId(p, packages);
    if (siblings.some(other => other.id === p.id && other.version !== p.version))
      name += '_v' + p.version.replaceAll('.', '_');
    name = name.slice(0, 90);
    let next = name;
    for (let i = 2; taken.includes(next); i++) next = name + '_' + i;
    keep(p, next);
  }
  return aliases;
}

export function bindingSource(packages, aliases) {
  const taken = [];
  return packages.map(p => {
    const name = aliases.get(pinKey(p));
    if (!name || aliasProblem(name, taken)) throw Error('Invalid binding name.');
    taken.push(name);
    return 'export const ' + name + ' = Object.freeze(' + JSON.stringify(pinOf(p), null, 2) + ');\n';
  }).join('\n');
}
