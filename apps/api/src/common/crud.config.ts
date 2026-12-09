import { CrudConfigService, type CrudGlobalConfig } from '@dataui/crud';

/**
 * Defaults for every @Crud() controller. Must be loaded before any controller
 * module is imported, so main.ts calls setupCrudConfig() first.
 */
export const crudGlobalConfig: CrudGlobalConfig = {
  params: {
    id: { field: 'id', type: 'uuid', primary: true },
  },
  query: {
    maxLimit: 100,
    limit: 25,
    alwaysPaginate: true,
    softDelete: true,
  },
  routes: {
    exclude: ['replaceOneBase', 'createManyBase'],
  },
};

export function setupCrudConfig(): void {
  CrudConfigService.load(crudGlobalConfig);
}
