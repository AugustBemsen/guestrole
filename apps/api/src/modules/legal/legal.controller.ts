import { Controller, Get, Header } from '@nestjs/common';
import { LegalService } from './legal.service';

/** Public: legal page versions and the support address (GR-33). */
@Controller('legal')
export class LegalController {
  constructor(private readonly legal: LegalService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  info() {
    return this.legal.info();
  }
}
