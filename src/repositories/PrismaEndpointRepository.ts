import {
  Prisma,
  type Endpoint,
  type Field,
  type PrismaClient,
} from '../generated/prisma/client.js';
import { MockForgeError } from '../domain/errors.js';
import type {
  ValidatedAddFieldInput,
  ValidatedClearResponseOverrideInput,
  ValidatedCreateEndpointInput,
  ValidatedRemoveFieldInput,
  ValidatedSetResponseOverrideInput,
  ValidatedUpdateEndpointInput,
} from '../domain/schemas.js';
import type {
  EndpointDefinition,
  FieldDefinition,
  FieldType,
  HttpMethod,
} from '../domain/types.js';
import type { EndpointRepository } from './EndpointRepository.js';

type EndpointWithFieldsRow = Endpoint & { fields: Field[] };

function mapFieldRow(row: Field): FieldDefinition {
  return {
    id: row.id,
    endpointId: row.endpointId,
    name: row.name,
    fieldType: row.fieldType as FieldType,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEndpointRow(row: EndpointWithFieldsRow): EndpointDefinition {
  return {
    id: row.id,
    method: row.method as HttpMethod,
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
        include: {
          fields: {
            orderBy: { createdAt: 'asc' },
          },
        },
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
      include: {
        fields: {
          orderBy: { createdAt: 'asc' },
        },
      },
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
      include: {
        fields: {
          orderBy: { createdAt: 'asc' },
        },
      },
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
        include: {
          fields: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      return mapEndpointRow(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new MockForgeError('ENDPOINT_NOT_FOUND', `Endpoint ${method} ${path} was not found`, {
          cause: error,
        });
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
        throw new MockForgeError('ENDPOINT_NOT_FOUND', `Endpoint ${method} ${path} was not found`, {
          cause: error,
        });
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
        include: {
          fields: {
            orderBy: { createdAt: 'asc' },
          },
        },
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
          throw new MockForgeError(
            'ENDPOINT_NOT_FOUND',
            `Endpoint ${input.method} ${input.path} not found`,
            { cause: error },
          );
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
        include: {
          fields: true,
        },
      });

      if (!endpoint) {
        throw new MockForgeError(
          'ENDPOINT_NOT_FOUND',
          `Endpoint ${input.method} ${input.path} not found`,
        );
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
        include: {
          fields: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      return mapEndpointRow(updated);
    });
  }
}
