/**
 * Forty tools that have nothing to do with the questions. A real server or gateway offers many tools
 * of which a task needs few; without these, "load every definition" and "search for definitions"
 * would be the same thing. Calling one returns an error.
 */
import type { ToolDef } from './data.ts'

const AREAS: [string, string, string[]][] = [
  ['calendar', 'calendar event', ['calendarId', 'start', 'end', 'attendee']],
  ['mail', 'email message', ['folder', 'from', 'subject', 'after']],
  ['drive', 'file in shared storage', ['folderId', 'mimeType', 'owner', 'modifiedAfter']],
  ['repo', 'pull request in a code repository', ['repository', 'author', 'state', 'label']],
  ['deploy', 'deployment of a service', ['service', 'environment', 'version', 'region']],
  ['hr', 'employee record', ['department', 'manager', 'location', 'startedAfter']],
  ['inventory', 'warehouse stock item', ['warehouse', 'sku', 'belowQuantity', 'supplier']],
  ['campaign', 'marketing campaign', ['channel', 'audience', 'startedAfter', 'budgetAbove']],
]
const VERBS: [string, (noun: string) => string][] = [
  ['list', (n) => `List every ${n} that matches the filters, 50 per page. Returns {items, nextCursor}.`],
  ['get', (n) => `Fetch one ${n} by id with all of its fields.`],
  ['search', (n) => `Full-text search over every ${n}. Returns the ten best matches with a relevance score.`],
  ['create', (n) => `Create a new ${n}. Returns the created record with its id.`],
  ['update', (n) => `Change fields of an existing ${n}. Fields left out keep their value.`],
]

export const DISTRACTORS: ToolDef[] = AREAS.flatMap(([area, noun, fields]) =>
  VERBS.map(([verb, describe]) => ({
    name: `${area}_${verb}`,
    description: describe(noun),
    input_schema: {
      type: 'object' as const,
      properties: {
        ...(verb === 'get' || verb === 'update' ? { id: { type: 'string', description: `Id of the ${noun}` } } : {}),
        ...(verb === 'search' ? { query: { type: 'string', description: 'Words to look for' } } : {}),
        ...Object.fromEntries(fields.map((f) => [f, { type: 'string', description: `Filter or value: ${f}` }])),
        ...(verb === 'list' ? { cursor: { type: 'string', description: 'nextCursor of the previous page' } } : {}),
      },
      ...(verb === 'get' || verb === 'update' ? { required: ['id'] } : verb === 'search' ? { required: ['query'] } : {}),
      additionalProperties: false as const,
    },
  })),
)

/** A definition as one line a program author can read: name(args) and what it returns. */
export function signature(d: ToolDef): string {
  const req = new Set(d.input_schema.required ?? [])
  const args = Object.entries(d.input_schema.properties)
    .map(([k, v]) => {
      const s = v as { type?: string; enum?: string[] }
      return `${k}${req.has(k) ? '' : '?'}: ${s.enum ? s.enum.map((e) => `'${e}'`).join('|') : (s.type ?? 'unknown')}`
    })
    .join(', ')
  return `${d.name}({${args}}) - ${d.description}`
}
