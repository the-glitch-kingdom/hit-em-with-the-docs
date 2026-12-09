import { z } from 'zod';

// zod 4 words its default issues differently from zod 3 (3.8.0). Audit, integrate and the library API print these, so
// the 3.x wording is kept; an issue shape not listed here falls back to zod 4's own message.
function get_received_type(input: unknown): string {
  if (input === null) return 'null';
  if (Array.isArray(input)) return 'array';
  if (typeof input === 'number' && Number.isNaN(input)) return 'nan';
  return typeof input;
}

function format_options(values: readonly unknown[]): string {
  return values.map((value) => (typeof value === 'string' ? `'${value}'` : String(value))).join(' | ');
}

function format_size(issue: { origin?: string; inclusive?: boolean; exact?: boolean }, bound: unknown, direction: 'least' | 'most'): string | undefined {
  const qualifier = issue.exact ? 'exactly' : issue.inclusive === false ? (direction === 'least' ? 'over' : 'under') : `at ${direction}`;
  if (issue.origin === 'string') return `String must contain ${qualifier} ${String(bound)} character(s)`;
  if (issue.origin === 'array') return `Array must contain ${qualifier} ${String(bound)} element(s)`;
  if (issue.origin === 'number') {
    const comparison = direction === 'least' ? (issue.inclusive === false ? 'greater than' : 'greater than or equal to') : issue.inclusive === false ? 'less than' : 'less than or equal to';
    return `Number must be ${comparison} ${String(bound)}`;
  }
  return undefined;
}

// customError is zod's own option name
z.config({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  customError: (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        if (issue.input === undefined) return 'Required';
        if (issue.expected === 'int') return `Expected integer, received ${Number.isInteger(issue.input) ? 'integer' : 'float'}`;
        return `Expected ${issue.expected}, received ${get_received_type(issue.input)}`;
      case 'invalid_value': {
        const values = issue.values;
        if (issue.input === undefined) return 'Required';
        if (values.length === 1) return `Invalid literal value, expected ${JSON.stringify(values[0])}`;
        if (typeof issue.input !== 'string') return `Expected ${format_options(values)}, received ${get_received_type(issue.input)}`;
        return `Invalid enum value. Expected ${format_options(values)}, received '${issue.input}'`;
      }
      case 'too_small':
        return format_size(issue, issue.minimum, 'least');
      case 'too_big':
        return format_size(issue, issue.maximum, 'most');
      case 'invalid_format':
        return issue.format === 'regex' ? 'Invalid' : undefined;
      case 'invalid_union':
        return 'Invalid input';
      case 'unrecognized_keys':
        return `Unrecognized key(s) in object: ${issue.keys.map((key) => `'${key}'`).join(', ')}`;
      default:
        return undefined;
    }
  },
});
