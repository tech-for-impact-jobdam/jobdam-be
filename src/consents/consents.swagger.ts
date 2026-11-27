import type { SchemaObject } from '@nestjs/swagger';

const boolean: SchemaObject = { type: 'boolean' };
const timestamp: SchemaObject = { type: 'string', format: 'date-time' };
const sampleTime = '2026-11-24T01:12:00.000Z';
export const marketingBody: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['marketing'],
  properties: { marketing: boolean },
  example: { marketing: false },
};
export const currentResponse: SchemaObject = {
  type: 'object',
  required: ['consents'],
  properties: {
    consents: {
      type: 'object',
      required: ['terms', 'privacy', 'marketing'],
      properties: { terms: boolean, privacy: boolean, marketing: boolean },
    },
  },
  example: { consents: { terms: true, privacy: true, marketing: false } },
};
export const updateResponse: SchemaObject = {
  type: 'object',
  required: ['consents', 'changedAt'],
  properties: { consents: marketingBody, changedAt: timestamp },
  example: { consents: { marketing: false }, changedAt: sampleTime },
};
export const historyResponse: SchemaObject = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['purpose', 'granted', 'version', 'at'],
        properties: {
          purpose: {
            type: 'string',
            enum: ['TERMS', 'PRIVACY', 'MARKETING', 'PUBLIC_PROFILE'],
          },
          granted: boolean,
          version: { type: 'string' },
          at: timestamp,
        },
      },
    },
    nextCursor: { type: 'string', nullable: true },
  },
  example: {
    items: [
      {
        purpose: 'PUBLIC_PROFILE',
        granted: false,
        version: 'public-v1',
        at: sampleTime,
      },
    ],
    nextCursor: null,
  },
};
