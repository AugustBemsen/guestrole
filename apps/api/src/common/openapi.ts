import type { OpenAPIObject } from '@nestjs/swagger';

type Loose = Record<string, unknown> & {
  operationId?: string;
  parameters?: Loose[];
  responses?: Record<string, Loose>;
};

const CRUD_OPERATION =
  /^(getMany|getOne|createOne|createMany|updateOne|replaceOne|deleteOne|recoverOne)Base(\w+?)Controller(\w+)$/;

const CRUD_NAMES: Record<string, (model: string) => string> = {
  getMany: (m) => `list${m}s`,
  getOne: (m) => `get${m}`,
  createOne: (m) => `create${m}`,
  createMany: (m) => `createMany${m}`,
  updateOne: (m) => `update${m}`,
  replaceOne: (m) => `replace${m}`,
  deleteOne: (m) => `delete${m}`,
  recoverOne: (m) => `recover${m}`,
};

/** Default operationId for hand-written routes: `Health_check` -> Orval's `useHealthCheck`. */
export const operationIdFactory = (controllerKey: string, methodKey: string) =>
  `${controllerKey.replace(/Controller$/, '')}_${methodKey}`;

/**
 * @dataui/crud documents its routes in Swagger 2 style. Rewrite them as valid
 * OpenAPI 3 so Orval accepts the spec, and give them readable operationIds
 * (getManyBaseCreatorsControllerCreator -> listCreator -> useListCreator).
 */
export function normalizeCrudOpenApi(document: OpenAPIObject): OpenAPIObject {
  for (const pathItem of Object.values(document.paths)) {
    for (const operation of Object.values(pathItem) as Loose[]) {
      if (!operation || typeof operation !== 'object' || !('responses' in operation)) continue;

      const match = CRUD_OPERATION.exec(operation.operationId ?? '');
      if (match) operation.operationId = CRUD_NAMES[match[1]](match[3]);

      for (const param of operation.parameters ?? []) {
        if ('collectionFormat' in param) {
          param.style = 'form';
          param.explode = param.collectionFormat === 'multi';
          delete param.collectionFormat;
        }
      }
      for (const response of Object.values(operation.responses ?? {})) {
        response.description ??= '';
      }
    }
  }
  return document;
}
