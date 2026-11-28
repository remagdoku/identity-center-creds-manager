/**
 * Pure, format-preserving editing of an AWS shared credentials file (INI).
 *
 * Only sections that carry the {@link MANAGED_MARKER} comment are ever modified or removed.
 * Everything else in the file (other profiles, comments, blank lines, line endings) is kept
 * byte-for-byte, so hand-maintained profiles are never touched.
 */

export const MANAGED_MARKER = '# managed-by: identity-center-creds-manager';

export interface ManagedProfile {
  profileName: string;
  accountId: string;
  roleName: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: Date;
}

export interface SectionInfo {
  name: string;
  managed: boolean;
}

export class ProfileConflictError extends Error {
  constructor(readonly profileName: string) {
    super(
      `Profile "${profileName}" already exists in the credentials file and is not managed by this app. ` +
        'Choose a different profile name or remove that section manually.',
    );
    this.name = 'ProfileConflictError';
  }
}

const PROFILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,127}$/;
const SECTION_HEADER = /^\s*\[([^\]]*)\]\s*(?:[#;].*)?$/;
const KEY_VALUE = /^\s*[^\s=#;[][^=]*=/;
const COMMENT = /^\s*[#;]/;

export function isValidProfileName(name: string): boolean {
  return PROFILE_NAME_PATTERN.test(name);
}

interface ParsedFile {
  bom: string;
  eol: string;
  lines: string[];
}

interface Section {
  name: string;
  /** Index of the `[name]` header line. */
  start: number;
  /** Exclusive end of the section region (next header or end of file). */
  end: number;
  managed: boolean;
}

function parse(text: string): ParsedFile {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const body = bom ? text.slice(1) : text;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  if (body.length === 0) return { bom, eol, lines: [] };
  const lines = body.split(/\r?\n/);
  if (body.endsWith('\n')) lines.pop();
  return { bom, eol, lines };
}

function serialize({ bom, eol, lines }: ParsedFile): string {
  if (lines.length === 0) return bom;
  return bom + lines.join(eol) + eol;
}

function isMarker(line: string): boolean {
  return line.trim().startsWith(MANAGED_MARKER);
}

function findSections(lines: string[]): Section[] {
  const sections: Section[] = [];
  lines.forEach((line, index) => {
    const match = SECTION_HEADER.exec(line);
    if (!match) return;
    const previous = sections.at(-1);
    if (previous) previous.end = index;
    sections.push({
      name: (match[1] ?? '').trim(),
      start: index,
      end: lines.length,
      managed: false,
    });
  });
  for (const section of sections) {
    section.managed = lines.slice(section.start + 1, section.end).some(isMarker);
  }
  return sections;
}

/**
 * Returns the exclusive end of the lines that belong to a managed section: the header, our marker,
 * key/value pairs and blank lines. It stops at the first foreign comment so that a comment written
 * by the user right above the next section is never deleted together with our section.
 */
function managedBlockEnd(lines: string[], section: Section): number {
  // Sections are removed bottom-up, so `section.end` may point past the (shortened) file.
  const limit = Math.min(section.end, lines.length);
  let index = section.start + 1;
  while (index < limit) {
    const line = lines[index] ?? '';
    const ours =
      line.trim() === '' || isMarker(line) || (KEY_VALUE.test(line) && !COMMENT.test(line));
    if (!ours) break;
    index++;
  }
  return index;
}

/** Splits a managed block into content lines and the trailing blank lines that separate it. */
function contentEnd(lines: string[], start: number, end: number): number {
  let index = end;
  while (index > start + 1 && (lines[index - 1] ?? '').trim() === '') index--;
  return index;
}

function assertSafeValue(field: string, value: string): void {
  if (value.length === 0 || /[\r\n]/.test(value)) {
    throw new Error(`Refusing to write an empty or multi-line value for ${field}.`);
  }
}

function renderSection(profile: ManagedProfile): string[] {
  assertSafeValue('aws_access_key_id', profile.accessKeyId);
  assertSafeValue('aws_secret_access_key', profile.secretAccessKey);
  assertSafeValue('aws_session_token', profile.sessionToken);
  assertSafeValue('account id', profile.accountId);
  assertSafeValue('role name', profile.roleName);
  return [
    `[${profile.profileName}]`,
    `${MANAGED_MARKER} | account ${profile.accountId} | role ${profile.roleName} | expires ${profile.expiration.toISOString()}`,
    `aws_access_key_id = ${profile.accessKeyId}`,
    `aws_secret_access_key = ${profile.secretAccessKey}`,
    `aws_session_token = ${profile.sessionToken}`,
  ];
}

/** Lists every section in the file and whether it is managed by this app. */
export function listSections(text: string): SectionInfo[] {
  return findSections(parse(text).lines).map(({ name, managed }) => ({ name, managed }));
}

export function listManagedProfileNames(text: string): string[] {
  return [
    ...new Set(
      listSections(text)
        .filter((s) => s.managed)
        .map((s) => s.name),
    ),
  ];
}

/**
 * Inserts or replaces the managed section for `profile.profileName`.
 * @throws ProfileConflictError if an unmanaged section with the same name exists.
 */
export function upsertManagedProfile(text: string, profile: ManagedProfile): string {
  if (!isValidProfileName(profile.profileName)) {
    throw new Error(`Invalid profile name "${profile.profileName}".`);
  }
  const file = parse(text);
  const matches = findSections(file.lines).filter((s) => s.name === profile.profileName);
  if (matches.some((s) => !s.managed)) throw new ProfileConflictError(profile.profileName);

  const rendered = renderSection(profile);
  const [first, ...duplicates] = matches;

  // Remove duplicates bottom-up so earlier indexes stay valid.
  for (const duplicate of duplicates.reverse()) {
    file.lines.splice(duplicate.start, managedBlockEnd(file.lines, duplicate) - duplicate.start);
  }

  if (first) {
    const blockEnd = managedBlockEnd(file.lines, first);
    const end = contentEnd(file.lines, first.start, blockEnd);
    file.lines.splice(first.start, end - first.start, ...rendered);
  } else {
    const last = file.lines.at(-1);
    if (last !== undefined && last.trim() !== '') file.lines.push('');
    file.lines.push(...rendered);
  }
  return serialize(file);
}

/** Removes the managed section(s) named `profileName`. Unmanaged sections are left untouched. */
export function removeManagedProfile(text: string, profileName: string): string {
  return removeManagedWhere(text, (name) => name === profileName).text;
}

/** Removes every section managed by this app. */
export function removeAllManagedProfiles(text: string): { text: string; removed: string[] } {
  return removeManagedWhere(text, () => true);
}

export function removeManagedWhere(
  text: string,
  predicate: (profileName: string) => boolean,
): { text: string; removed: string[] } {
  const file = parse(text);
  const targets = findSections(file.lines).filter((s) => s.managed && predicate(s.name));
  if (targets.length === 0) return { text, removed: [] };
  for (const section of [...targets].reverse()) {
    const end = managedBlockEnd(file.lines, section);
    let start = section.start;
    // When the section was the last thing in the file, also drop the blank separator we added
    // before it, so that enable followed by disable restores the original file exactly.
    if (end === file.lines.length) {
      while (start > 0 && (file.lines[start - 1] ?? '').trim() === '') start--;
    }
    file.lines.splice(start, end - start);
  }
  return { text: serialize(file), removed: [...new Set(targets.map((s) => s.name))] };
}
