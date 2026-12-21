/**
 * RFC 4180 CSV serializer with strict spreadsheet formula injection neutralization.
 * Prefixes any cell value starting with =, +, -, @, \t, or \r (ignoring leading spaces)
 * with a single quote so Excel / LibreOffice / Google Sheets cannot execute it.
 */

const DANGEROUS_PREFIX_REGEX = /^[\s]*[=+\-@\t\r]/;

export const sanitizeCsvCell = (value) => {
  if (value === null || value === undefined) {
    return '';
  }

  // Numbers are safe unless non-finite
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  let str = String(value).replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');

  if (DANGEROUS_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }

  if (str.includes('"') || str.includes(',') || str.includes('\n')) {
    str = `"${str.replace(/"/g, '""')}"`;
  }

  return str;
};

export const buildCsv = (headers, rows) => {
  const headerLine = headers.map((h) => sanitizeCsvCell(h.label)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => sanitizeCsvCell(typeof h.value === 'function' ? h.value(row) : row[h.key])).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n') + '\r\n';
};
