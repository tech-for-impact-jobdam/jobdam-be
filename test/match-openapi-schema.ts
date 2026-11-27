import type { SchemaObject } from '@nestjs/swagger';
export function matches(schema: SchemaObject, value: unknown) {
  if (value === null) {
    expect(schema.nullable).toBe(true);
    return;
  }
  if (schema.type === 'object') {
    expect(value).toBeTypeOf('object');
    const obj = value as Record<string, unknown>;
    for (const field of schema.required ?? [])
      expect(Object.hasOwn(obj, field)).toBe(true);
    for (const [key, item] of Object.entries(obj)) {
      const property = schema.properties?.[key];
      expect(property, key).toBeDefined();
      matches(property as SchemaObject, item);
    }
  } else if (schema.type === 'array') {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[])
      matches(schema.items as SchemaObject, item);
  } else if (schema.type === 'integer')
    expect(Number.isInteger(value)).toBe(true);
  else expect(typeof value).toBe(schema.type);
  if (schema.enum) expect(schema.enum).toContain(value);
  if (schema.pattern) expect(value).toMatch(new RegExp(schema.pattern));
  if (schema.format === 'date-time')
    expect(
      Number.isNaN(Date.parse(typeof value === 'string' ? value : '')),
    ).toBe(false);
}
