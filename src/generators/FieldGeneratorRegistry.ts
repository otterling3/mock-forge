import { faker } from '@faker-js/faker';
import { MockForgeError } from '../domain/errors.js';
import type { FieldDefinition, FieldType, MockRecord } from '../domain/types.js';

/**
 * Strategy interface for generating a synthetic value for a single curated Field Type.
 */
export interface FieldGeneratorStrategy {
  generate(): unknown;
}

export type FieldSpecForGeneration = Pick<FieldDefinition, 'name' | 'fieldType'>;

const DEFAULT_FIELD_STRATEGIES: Record<FieldType, FieldGeneratorStrategy> = {
  uuid: { generate: () => faker.string.uuid() },
  fullName: { generate: () => faker.person.fullName() },
  firstName: { generate: () => faker.person.firstName() },
  lastName: { generate: () => faker.person.lastName() },
  email: { generate: () => faker.internet.email() },
  phone: { generate: () => faker.phone.number() },
  username: { generate: () => faker.internet.username() },
  number: { generate: () => faker.number.int({ min: 0, max: 10000 }) },
  integer: { generate: () => faker.number.int({ min: 0, max: 10000 }) },
  float: { generate: () => faker.number.float({ min: 0, max: 1000, fractionDigits: 2 }) },
  boolean: { generate: () => faker.datatype.boolean() },
  date: { generate: () => faker.date.recent().toISOString() },
  url: { generate: () => faker.internet.url() },
  text: { generate: () => faker.lorem.paragraph() },
  sentence: { generate: () => faker.lorem.sentence() },
  word: { generate: () => faker.lorem.word() },
  avatar: { generate: () => faker.image.avatar() },
  city: { generate: () => faker.location.city() },
  country: { generate: () => faker.location.country() },
  company: { generate: () => faker.company.name() },
  price: { generate: () => faker.commerce.price() },
};

/**
 * Strategy registry mapping each curated Field Type to its synthetic value generator.
 */
export class FieldGeneratorRegistry {
  private readonly strategies: Map<FieldType, FieldGeneratorStrategy>;

  public constructor(
    strategies: Record<FieldType, FieldGeneratorStrategy> = DEFAULT_FIELD_STRATEGIES,
  ) {
    this.strategies = new Map(
      Object.entries(strategies) as Array<[FieldType, FieldGeneratorStrategy]>,
    );
  }

  public has(fieldType: string): fieldType is FieldType {
    return this.strategies.has(fieldType as FieldType);
  }

  public getStrategy(fieldType: FieldType): FieldGeneratorStrategy {
    const strategy = this.strategies.get(fieldType);
    if (!strategy) {
      throw new MockForgeError(
        'VALIDATION_ERROR',
        `No field generator registered for field type "${String(fieldType)}"`,
      );
    }
    return strategy;
  }

  public generateValue(fieldType: FieldType): unknown {
    return this.getStrategy(fieldType).generate();
  }

  public generateRecord(fields: ReadonlyArray<FieldSpecForGeneration>): MockRecord {
    const record: MockRecord = {};
    for (const field of fields) {
      record[field.name] = this.generateValue(field.fieldType);
    }
    return record;
  }

  public generateRecords(
    fields: ReadonlyArray<FieldSpecForGeneration>,
    count: number,
  ): MockRecord[] {
    if (count <= 0) {
      return [];
    }
    return Array.from({ length: count }, () => this.generateRecord(fields));
  }
}

const defaultRegistry = new FieldGeneratorRegistry();

/**
 * Generates a single synthetic Record using the default FieldGeneratorRegistry.
 */
export function generateRecord(fields: ReadonlyArray<FieldSpecForGeneration>): MockRecord {
  return defaultRegistry.generateRecord(fields);
}

/**
 * Generates an array of `count` synthetic Records using the default FieldGeneratorRegistry.
 */
export function generateRecords(
  fields: ReadonlyArray<FieldSpecForGeneration>,
  count: number,
): MockRecord[] {
  return defaultRegistry.generateRecords(fields, count);
}
