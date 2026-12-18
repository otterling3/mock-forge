import { z } from 'zod';
import {
  Prisma,
  type Endpoint,
  type Field,
  type PrismaClient,
} from '../generated/prisma/client.js';
import { MockForgeError } from '../domain/errors.js';
import {
  fieldTypeSchema,
  type ValidatedAddFieldInput,
  type ValidatedClearResponseOverrideInput,
  type ValidatedCreateEndpointInput,
  type ValidatedRemoveFieldInput,
  type ValidatedSetResponseOverrideInput,
  type ValidatedUpdateEndpointInput,
} from '../domain/schemas.js';
import {
  HTTP_METHODS,
  type EndpointDefinition,
  type FieldDefinition,
  type HttpMethod,
} from '../domain/types.js';
import type { EndpointRepository } from './EndpointRepository.js';

const persistedHttpMethodSchema = z.enum(HTTP_METHODS);

type EndpointWithFieldsRow = Endpoint & { fields: Field[] };

export const INCLUDE_ORDERED_FIELDS = {
  fields: {
    orderBy: { createdAt: 'asc' },
  },
} as const satisfies Prisma.EndpointInclude;

function createEndpointNotFoundError(
  method: HttpMethod,
  path: string,
  cause?: unknown,
): MockForgeError {
  return new MockForgeError(
    'ENDPOINT_NOT_FOUND',
    `Endpoint ${method} ${path} not found`,
    cause !== undefined ? { cause } : undefined,
  );
}

function mapFieldRow(row: Field): FieldDefinition {
  const parsedFieldType = fieldTypeSchema.safeParse(row.fieldType);
  if (!parsedFieldType.success) {
    throw new MockForgeError(
      'DATABASE_ERROR',
      `Corrupt persisted Field "${row.name}" on Endpoint (${row.endpointId}): unsupported Field Type "${row.fieldType}"`,
    );
  }

  return {
    id: row.id,
    endpointId: row.endpointId,
    name: row.name,
    fieldType: parsedFieldType.data,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEndpointRow(row: EndpointWithFieldsRow): EndpointDefinition {
  const parsedMethod = persistedHttpMethodSchema.safeParse(row.method);
  if (!parsedMethod.success) {
    throw new MockForgeError(
      'DATABASE_ERROR',
      `Corrupt persisted Endpoint (${row.id}): invalid HTTP method "${row.method}"`,
    );
  }

  return {
    id: row.id,
    method: parsedMethod.data,
    path: row.path,
    count: row.count,
    latencyMs: row.latencyMs,
    errorRate: row.errorRate,
    responseOverride:
      row.responseOverrideStatus !== null
        ? {
            status: row.responseOverrideStatus,
            body: row.responseOverrideBody,
          }
        : null,
    fields: row.fields.map(mapFieldRow),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Prisma/PostgreSQL implementation of `EndpointRepository`.
 */
export class PrismaEndpointRepository implements EndpointRepository {
  public constructor(private readonly prisma: PrismaClient) {}

  public async create(input: ValidatedCreateEndpointInput): Promise<EndpointDefinition> {
    try {
      const created = await this.prisma.endpoint.create({
        data: {
          method: input.method,
          path: input.path,
          count: input.count,
          latencyMs: input.latencyMs,
          errorRate: input.errorRate,
          fields: {
            create: input.fields.map((field) => ({
              name: field.name,
              fieldType: field.fieldType,
            })),
          },
        },
        include: INCLUDE_ORDERED_FIELDS,
      });

      return mapEndpointRow(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new MockForgeError(
          'DUPLICATE_ENDPOINT',
          `Endpoint ${input.method} ${input.path} already exists`,
          { cause: error },
        );
      }

      throw error;
    }
  }

  public async findAll(): Promise<EndpointDefinition[]> {
    const rows = await this.prisma.endpoint.findMany({
      orderBy: [{ path: 'asc' }, { method: 'asc' }],
      include: INCLUDE_ORDERED_FIELDS,
    });

    return rows.map(mapEndpointRow);
  }

  public async findByMethodAndPath(
    method: HttpMethod,
    path: string,
  ): Promise<EndpointDefinition | null> {
    const row = await this.prisma.endpoint.findUnique({
      where: {
        method_path: {
          method,
          path,
        },
      },
      include: INCLUDE_ORDERED_FIELDS,
    });

    return row ? mapEndpointRow(row) : null;
  }

  public async setResponseOverride(
    input: ValidatedSetResponseOverrideInput,
  ): Promise<EndpointDefinition> {
    return this.updateEndpointByMethodAndPath(input.method, input.path, {
      responseOverrideStatus: input.status,
      responseOverrideBody: input.body === null ? Prisma.JsonNull : input.body,
    });
  }

  public async clearResponseOverride(
    input: ValidatedClearResponseOverrideInput,
  ): Promise<EndpointDefinition> {
    return this.updateEndpointByMethodAndPath(input.method, input.path, {
      responseOverrideStatus: null,
      responseOverrideBody: Prisma.DbNull,
    });
  }

  public async update(input: ValidatedUpdateEndpointInput): Promise<EndpointDefinition> {
    const data: Prisma.EndpointUpdateInput = {};
    if (input.count !== undefined) {
      data.count = input.count;
    }
    if (input.latencyMs !== undefined) {
      data.latencyMs = input.latencyMs;
    }
    if (input.errorRate !== undefined) {
      data.errorRate = input.errorRate;
    }

    return this.updateEndpointByMethodAndPath(input.method, input.path, data);
  }

  private async updateEndpointByMethodAndPath(
    method: HttpMethod,
    path: string,
    data: Prisma.EndpointUpdateInput,
  ): Promise<EndpointDefinition> {
    try {
      const updated = await this.prisma.endpoint.update({
        where: {
          method_path: {
            method,
            path,
          },
        },
        data,
        include: INCLUDE_ORDERED_FIELDS,
      });

      return mapEndpointRow(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw createEndpointNotFoundError(method, path, error);
      }

      throw error;
    }
  }

  public async delete(method: HttpMethod, path: string): Promise<void> {
    try {
      await this.prisma.endpoint.delete({
        where: {
          method_path: {
            method,
            path,
          },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw createEndpointNotFoundError(method, path, error);
      }

      throw error;
    }
  }

  public async addField(input: ValidatedAddFieldInput): Promise<EndpointDefinition> {
    try {
      const updated = await this.prisma.endpoint.update({
        where: {
          method_path: {
            method: input.method,
            path: input.path,
          },
        },
        data: {
          fields: {
            create: {
              name: input.field.name,
              fieldType: input.field.fieldType,
            },
          },
        },
        include: INCLUDE_ORDERED_FIELDS,
      });

      return mapEndpointRow(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          throw new MockForgeError(
            'DUPLICATE_FIELD',
            `Field "${input.field.name}" already exists on endpoint ${input.method} ${input.path}`,
            { cause: error },
          );
        }
        if (error.code === 'P2025') {
          throw createEndpointNotFoundError(input.method, input.path, error);
        }
      }

      throw error;
    }
  }

  public async removeField(input: ValidatedRemoveFieldInput): Promise<EndpointDefinition> {
    return this.prisma.$transaction(async (tx) => {
      const endpoint = await tx.endpoint.findUnique({
        where: {
          method_path: {
            method: input.method,
            path: input.path,
          },
        },
        include: INCLUDE_ORDERED_FIELDS,
      });

      if (!endpoint) {
        throw createEndpointNotFoundError(input.method, input.path);
      }

      const targetField = endpoint.fields.find((field) => field.name === input.fieldName);
      if (!targetField) {
        throw new MockForgeError(
          'FIELD_NOT_FOUND',
          `Field "${input.fieldName}" not found on endpoint ${input.method} ${input.path}`,
        );
      }

      const updated = await tx.endpoint.update({
        where: { id: endpoint.id },
        data: {
          fields: {
            delete: { id: targetField.id },
          },
        },
        include: INCLUDE_ORDERED_FIELDS,
      });

      return mapEndpointRow(updated);
    });
  }
}
