import sax, {
  type QualifiedAttribute,
  type QualifiedTag,
  type SAXOptions,
} from 'sax';

import { readPayrollXlsxParts } from './xlsx-container';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const fail = (reason: string): never => {
  throw new Error(`Unsupported XLSX: ${reason}.`);
};
type PathPart = { local: string; uri: string };
type Hooks = {
  root: PathPart;
  open?: (tag: QualifiedTag, path: PathPart[]) => void;
  text?: (value: string, path: PathPart[]) => void;
  close?: (tag: PathPart, path: PathPart[]) => void;
};
function xml(bytes: Uint8Array | undefined, hooks: Hooks) {
  if (!bytes) return fail('missing XML part');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('invalid XML encoding');
  }
  const p = sax.parser(true, {
    xmlns: true,
    strictEntities: true,
  } as SAXOptions);
  const stack: PathPart[] = [];
  let count = 0;
  p.ondoctype = () => fail('DOCTYPE');
  p.onsgmldeclaration = () => fail('declaration');
  p.onprocessinginstruction = (node) => {
    if (node.name.toLowerCase() !== 'xml') fail('processing instruction');
  };
  p.onerror = () => fail('malformed XML');
  p.onopentag = (raw) => {
    const tag = raw as QualifiedTag;
    if (++count > 100_000 || stack.length >= 64) return fail('XML complexity');
    if (
      !stack.length &&
      (tag.local !== hooks.root.local || tag.uri !== hooks.root.uri)
    )
      return fail('XML root');
    stack.push({ local: tag.local, uri: tag.uri });
    hooks.open?.(tag, stack);
  };
  p.ontext = (value) => hooks.text?.(value, stack);
  p.oncdata = (value) => hooks.text?.(value, stack);
  p.onclosetag = () => {
    const node = stack.at(-1);
    if (!node) return fail('XML nesting');
    hooks.close?.(node, stack);
    stack.pop();
  };
  p.write(text).close();
  if (stack.length || !count) fail('XML nesting');
}
function attr(tag: QualifiedTag, local: string, uri = ''): string | undefined {
  const matches = Object.values(tag.attributes).filter(
    (a: QualifiedAttribute) => a.local === local && a.uri === uri
  );
  if (matches.length > 1) return fail('duplicate attribute');
  return matches[0]?.value;
}
function pathIs(path: PathPart[], ...locals: string[]) {
  return (
    path.length === locals.length &&
    path.every((p, i) => p.uri === MAIN && p.local === locals[i])
  );
}
function boundedText(value: string) {
  if (
    value.length > 256 ||
    /_x[0-9a-f]{4}_/i.test(value) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
  )
    return fail('unsupported cell text');
  return value;
}
const bool = (v: string | undefined) => {
  if (v === undefined || v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  return fail('invalid boolean');
};

export type WorkbookCell = {
  column: number;
  kind: 'text' | 'number' | 'formula' | 'unsupported';
  value: string;
  hidden: boolean;
  style?: number;
  numericFormatUnverified?: boolean;
};
export type WorkbookRow = {
  row: number;
  hidden: boolean;
  cells: WorkbookCell[];
};
export type PayrollWorkbookSheet = {
  name: string;
  id: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  rows: WorkbookRow[];
};

/** Read bounded XLSX data for a future preview. No payroll write or approval. */
export function readPayrollWorkbook(bytes: Uint8Array): PayrollWorkbookSheet[] {
  const parts = readPayrollXlsxParts(bytes);
  for (const name of parts.keys())
    if (
      /^xl\/(?:externalLinks|embeddings)\//i.test(name) ||
      /vbaProject/i.test(name)
    )
      fail('external links or macros');
  xml(parts.get('[Content_Types].xml'), {
    root: { local: 'Types', uri: CONTENT },
    open(tag) {
      if (
        tag.uri === CONTENT &&
        Object.values(tag.attributes).some((a) =>
          /macroenabled|vbaProject/i.test(a.value)
        )
      )
        fail('macros');
    },
  });
  // Never dereference a relationship; even ignored parts may not reference external data.
  for (const [name, content] of parts)
    if (/\.rels$/i.test(name))
      xml(content, {
        root: { local: 'Relationships', uri: PKG },
        open(tag) {
          if (tag.uri !== PKG || tag.local !== 'Relationship') return;
          const mode = attr(tag, 'TargetMode'),
            target = attr(tag, 'Target') || '';
          if (
            (mode !== undefined && mode !== 'Internal') ||
            /:|^\/\//.test(target)
          )
            fail('external or invalid relationship');
        },
      });
  const relationships = new Map<string, string>();
  let sharedStringsLinked = false;
  let stylesLinked = false;
  const allRelationIds = new Set<string>();
  xml(parts.get('xl/_rels/workbook.xml.rels'), {
    root: { local: 'Relationships', uri: PKG },
    open(tag) {
      if (tag.uri !== PKG || tag.local !== 'Relationship') return;
      const id = attr(tag, 'Id'),
        type = attr(tag, 'Type'),
        target = attr(tag, 'Target');
      if (!id || !target || allRelationIds.has(id))
        return fail('workbook relationships');
      allRelationIds.add(id);
      if (type === REL + '/worksheet') {
        const path = target.startsWith('/xl/')
          ? target.slice(1)
          : 'xl/' + target;
        if (
          !/^xl\/worksheets\/sheet[1-9]\d*\.xml$/.test(path) ||
          !parts.has(path)
        )
          return fail('worksheet path');
        relationships.set(id, path);
      } else if (type === REL + '/sharedStrings') {
        if (
          sharedStringsLinked ||
          !['sharedStrings.xml', '/xl/sharedStrings.xml'].includes(target) ||
          !parts.has('xl/sharedStrings.xml')
        )
          return fail('shared strings relationship');
        sharedStringsLinked = true;
      } else if (type === REL + '/styles') {
        if (
          stylesLinked ||
          !['styles.xml', '/xl/styles.xml'].includes(target) ||
          !parts.has('xl/styles.xml')
        )
          return fail('styles relationship');
        stylesLinked = true;
      }
    },
  });
  const sheets: Array<{
    name: string;
    id: string;
    state: 'visible' | 'hidden' | 'veryHidden';
    path: string;
  }> = [];
  const seenIds = new Set<string>(),
    seenPaths = new Set<string>();
  xml(parts.get('xl/workbook.xml'), {
    root: { local: 'workbook', uri: MAIN },
    open(tag, path) {
      if (tag.uri === MAIN && tag.local === 'externalReferences')
        fail('external links');
      if (!pathIs(path, 'workbook', 'sheets', 'sheet')) return;
      const name = attr(tag, 'name'),
        id = attr(tag, 'id', REL),
        state = attr(tag, 'state') || 'visible';
      if (
        !name ||
        name.length > 31 ||
        !id ||
        !relationships.has(id) ||
        seenIds.has(id) ||
        !['visible', 'hidden', 'veryHidden'].includes(state)
      )
        return fail('worksheet metadata');
      const target = relationships.get(id)!;
      if (seenPaths.has(target)) return fail('duplicate worksheet');
      seenIds.add(id);
      seenPaths.add(target);
      sheets.push({
        name: boundedText(name),
        id,
        state: state as 'visible' | 'hidden' | 'veryHidden',
        path: target,
      });
      if (sheets.length > 20) fail('too many sheets');
    },
  });
  if (!sheets.length) return fail('no worksheets');
  if (parts.has('xl/sharedStrings.xml') !== sharedStringsLinked)
    return fail('shared strings relationship');
  if (parts.has('xl/styles.xml') !== stylesLinked)
    return fail('styles relationship');
  // Only recognize a narrowly defined General default. The default cell xf
  // and its parent must both explicitly be built-in General, and that format
  // must not be redefined. All other styles remain unverified.
  let defaultFormatSafe = false;
  if (stylesLinked) {
    let parents = 0,
      cells = 0,
      parentGeneral = false,
      cellGeneral = false;
    let parentSections = 0,
      cellSections = 0,
      customGeneral = false;
    xml(parts.get('xl/styles.xml'), {
      root: { local: 'styleSheet', uri: MAIN },
      open(tag, path) {
        if (pathIs(path, 'styleSheet', 'cellStyleXfs')) parentSections++;
        if (pathIs(path, 'styleSheet', 'cellXfs')) cellSections++;
        if (
          pathIs(path, 'styleSheet', 'numFmts', 'numFmt') &&
          /^\+?0+$/.test(attr(tag, 'numFmtId') ?? '')
        )
          customGeneral = true;
        if (pathIs(path, 'styleSheet', 'cellStyleXfs', 'xf') && parents++ === 0)
          parentGeneral = attr(tag, 'numFmtId') === '0';
        if (pathIs(path, 'styleSheet', 'cellXfs', 'xf') && cells++ === 0)
          cellGeneral =
            attr(tag, 'numFmtId') === '0' && (attr(tag, 'xfId') ?? '0') === '0';
      },
    });
    defaultFormatSafe =
      parentSections === 1 &&
      cellSections === 1 &&
      parents > 0 &&
      cells > 0 &&
      parentGeneral &&
      cellGeneral &&
      !customGeneral;
  }
  const strings: string[] = [];
  let current: string | null = null;
  if (parts.has('xl/sharedStrings.xml'))
    xml(parts.get('xl/sharedStrings.xml'), {
      root: { local: 'sst', uri: MAIN },
      open(_tag, path) {
        if (pathIs(path, 'sst', 'si')) {
          if (current !== null) fail('shared string');
          current = '';
        }
      },
      text(value, path) {
        if (
          current !== null &&
          (pathIs(path, 'sst', 'si', 't') ||
            pathIs(path, 'sst', 'si', 'r', 't'))
        )
          current = boundedText(current + value);
      },
      close(_node, path) {
        if (pathIs(path, 'sst', 'si')) {
          if (current === null) return fail('shared string');
          strings.push(current);
          current = null;
          if (strings.length > 25_000) fail('too many strings');
        }
      },
    });
  let totalRows = 0;
  return sheets.map((sheet) => {
    const rows: WorkbookRow[] = [];
    const hiddenCols = new Set<number>();
    const styledCols = new Set<number>();
    const styledRows = new Set<number>();
    let dynamicFormats = false;
    let row: WorkbookRow | null = null;
    let cell: {
      column: number;
      type: string;
      value: string;
      formula: boolean;
      style?: number;
      valueCount: number;
      inlineCount: number;
    } | null = null;
    let inValue = false;
    let lastRow = 0;
    xml(parts.get(sheet.path), {
      root: { local: 'worksheet', uri: MAIN },
      open(tag, path) {
        const parent = path.slice(0, -1);
        if (
          (pathIs(parent, 'worksheet', 'sheetData') &&
            (tag.uri !== MAIN || tag.local !== 'row')) ||
          (pathIs(parent, 'worksheet', 'sheetData', 'row') &&
            (tag.uri !== MAIN || tag.local !== 'c'))
        )
          fail('unexpected worksheet structure');
        if (cell && tag.local === 'f') cell.formula = true;
        if (
          pathIs(path, 'worksheet', 'conditionalFormatting') ||
          pathIs(path, 'worksheet', 'tableParts')
        )
          dynamicFormats = true;
        if (pathIs(path, 'worksheet', 'mergeCells')) fail('merged cells');
        if (
          pathIs(path, 'worksheet', 'sheetFormatPr') &&
          bool(attr(tag, 'zeroHeight'))
        )
          fail('default hidden rows');
        if (
          pathIs(path, 'worksheet', 'cols', 'col') &&
          bool(attr(tag, 'hidden'))
        ) {
          const min = Number(attr(tag, 'min')),
            max = Number(attr(tag, 'max'));
          if (
            !Number.isSafeInteger(min) ||
            !Number.isSafeInteger(max) ||
            min < 1 ||
            max < min ||
            max > 16384
          )
            fail('hidden columns');
          for (let n = min; n <= Math.min(max, 50); n++) hiddenCols.add(n);
        }
        if (
          pathIs(path, 'worksheet', 'cols', 'col') &&
          attr(tag, 'style') !== undefined
        ) {
          const min = Number(attr(tag, 'min')),
            max = Number(attr(tag, 'max'));
          if (
            !Number.isSafeInteger(min) ||
            !Number.isSafeInteger(max) ||
            min < 1 ||
            max < min ||
            max > 16384
          )
            return fail('styled columns');
          for (let n = min; n <= Math.min(max, 50); n++) styledCols.add(n);
        }
        if (pathIs(path, 'worksheet', 'sheetData', 'row')) {
          const n = Number(attr(tag, 'r'));
          if (
            !Number.isSafeInteger(n) ||
            n < 1 ||
            n > 1_048_576 ||
            n <= lastRow ||
            row
          )
            return fail('row coordinates');
          lastRow = n;
          if (attr(tag, 's') !== undefined || bool(attr(tag, 'customFormat')))
            styledRows.add(n);
          row = { row: n, hidden: bool(attr(tag, 'hidden')), cells: [] };
          if (++totalRows > 1000 || rows.length >= 501) fail('too many rows');
        }
        if (pathIs(path, 'worksheet', 'sheetData', 'row', 'c')) {
          if (!row || cell) return fail('cell nesting');
          const address = attr(tag, 'r') || '';
          const m = /^([A-Z]{1,3})([1-9]\d*)$/.exec(address);
          if (!m || Number(m[2]) !== row.row) return fail('cell coordinates');
          let column = 0;
          for (const ch of m[1]) column = column * 26 + ch.charCodeAt(0) - 64;
          if (column > 50 || row.cells.some((x) => x.column === column))
            return fail('cell columns');
          const rawStyle = attr(tag, 's');
          const style = rawStyle === undefined ? undefined : Number(rawStyle);
          if (
            style !== undefined &&
            (!Number.isSafeInteger(style) || style < 0 || style > 100_000)
          )
            return fail('cell style');
          cell = {
            column,
            type: attr(tag, 't') || 'n',
            value: '',
            formula: false,
            valueCount: 0,
            inlineCount: 0,
            ...(style === undefined ? {} : { style }),
          };
        }
        if (cell && pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'f'))
          cell.formula = true;
        if (cell && pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'is')) {
          if (cell.type !== 'inlineStr' || ++cell.inlineCount > 1)
            fail('invalid inline string');
        }
        if (cell && pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'v')) {
          if (cell.type === 'inlineStr' || ++cell.valueCount > 1)
            fail('multiple or invalid cell values');
          inValue = true;
        }
        if (
          cell &&
          (pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'is', 't') ||
            pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'is', 'r', 't'))
        )
          inValue = true;
      },
      text(value) {
        if (cell && inValue) cell.value = boundedText(cell.value + value);
      },
      close(_node, path) {
        if (
          pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'v') ||
          pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'is', 't') ||
          pathIs(path, 'worksheet', 'sheetData', 'row', 'c', 'is', 'r', 't')
        )
          inValue = false;
        if (pathIs(path, 'worksheet', 'sheetData', 'row', 'c')) {
          if (!cell || !row) return fail('cell nesting');
          let kind: WorkbookCell['kind'] = 'unsupported',
            value = '';
          if (cell.formula) kind = 'formula';
          else if (cell.type === 'inlineStr') {
            if (cell.inlineCount !== 1) return fail('missing inline string');
            kind = 'text';
            value = cell.value;
          } else if (cell.type === 's') {
            if (
              !/^\d+$/.test(cell.value) ||
              !Number.isSafeInteger(Number(cell.value)) ||
              Number(cell.value) >= strings.length
            )
              return fail('shared string index');
            kind = 'text';
            value = strings[Number(cell.value)];
          } else if (
            cell.type === 'n' &&
            /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(cell.value)
          ) {
            kind = 'number';
            value = cell.value;
          }
          row.cells.push({
            column: cell.column,
            kind,
            value,
            hidden: row.hidden || hiddenCols.has(cell.column),
            ...(cell.style === undefined ? {} : { style: cell.style }),
          });
          cell = null;
        }
        if (pathIs(path, 'worksheet', 'sheetData', 'row')) {
          if (!row || cell) return fail('row nesting');
          rows.push(row);
          row = null;
        }
      },
    });
    for (const item of rows)
      for (const value of item.cells) {
        value.hidden = item.hidden || hiddenCols.has(value.column);
        if (value.kind === 'number')
          value.numericFormatUnverified =
            !defaultFormatSafe ||
            value.style !== undefined ||
            styledRows.has(item.row) ||
            styledCols.has(value.column) ||
            dynamicFormats;
      }
    return { name: sheet.name, id: sheet.id, state: sheet.state, rows };
  });
}
