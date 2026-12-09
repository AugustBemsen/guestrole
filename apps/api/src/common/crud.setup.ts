// Side-effect import: loads the global @dataui/crud config. Import this first,
// before anything that pulls in a @Crud() controller, because the decorator
// reads the config when the controller class is defined.
import { setupCrudConfig } from './crud.config';

setupCrudConfig();
