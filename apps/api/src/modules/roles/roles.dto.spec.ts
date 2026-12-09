import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ProjectFieldsDto } from '../projects/projects.dto';
import { CreateRoleDto } from './roles.dto';

// Same options as the global ValidationPipe (src/app.ts).
function errors<T extends object>(cls: new () => T, body: object): string[] {
  const dto = plainToInstance(cls, body, { enableImplicitConversion: true });
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);
}

const role = { name: 'Barista', priceCents: 500, totalSpots: 1 };

describe('GR-9 validation', () => {
  it('price: 4.99 rejected, 5.00 and 10,000.00 accepted, above rejected, cents only', () => {
    expect(errors(CreateRoleDto, { ...role, priceCents: 499 })).toEqual(['priceCents']);
    expect(errors(CreateRoleDto, { ...role, priceCents: 500 })).toEqual([]);
    expect(errors(CreateRoleDto, { ...role, priceCents: 1_000_000 })).toEqual([]);
    expect(errors(CreateRoleDto, { ...role, priceCents: 1_000_001 })).toEqual(['priceCents']);
    expect(errors(CreateRoleDto, { ...role, priceCents: 500.5 })).toEqual(['priceCents']);
  });

  it('spots: 0 rejected, 1 and 500 accepted, 501 rejected', () => {
    expect(errors(CreateRoleDto, { ...role, totalSpots: 0 })).toEqual(['totalSpots']);
    expect(errors(CreateRoleDto, { ...role, totalSpots: 1 })).toEqual([]);
    expect(errors(CreateRoleDto, { ...role, totalSpots: 500 })).toEqual([]);
    expect(errors(CreateRoleDto, { ...role, totalSpots: 501 })).toEqual(['totalSpots']);
  });

  it('extra slots need a label and a real boolean for required', () => {
    const extra = { label: 'In costume', kind: 'photo', required: true };
    expect(errors(CreateRoleDto, { ...role, extras: [extra] })).toEqual([]);
    expect(errors(CreateRoleDto, { ...role, extras: [{ ...extra, required: 'false' }] })).toEqual([
      'extras',
    ]);
    expect(errors(CreateRoleDto, { ...role, extras: [{ ...extra, label: '' }] })).toEqual([
      'extras',
    ]);
    expect(
      errors(CreateRoleDto, { ...role, extras: Array.from({ length: 11 }, () => extra) }),
    ).toEqual(['extras']);
  });

  it('project fields: title 80, description 2000, month-year release, zoned closing time', () => {
    expect(errors(ProjectFieldsDto, { title: 'x'.repeat(80) })).toEqual([]);
    expect(errors(ProjectFieldsDto, { title: 'x'.repeat(81) })).toEqual(['title']);
    expect(errors(ProjectFieldsDto, { description: 'x'.repeat(2001) })).toEqual(['description']);
    expect(errors(ProjectFieldsDto, { releaseEstimate: '2027-04' })).toEqual([]);
    expect(errors(ProjectFieldsDto, { releaseEstimate: '2027-4' })).toEqual(['releaseEstimate']);
    expect(errors(ProjectFieldsDto, { closesAt: '2027-01-10T12:00:00Z' })).toEqual([]);
    expect(errors(ProjectFieldsDto, { closesAt: '2027-01-10T12:00:00' })).toEqual(['closesAt']);
    expect(errors(ProjectFieldsDto, { type: 'short_film' })).toEqual(['type']);
    expect(errors(ProjectFieldsDto, { disclosures: { modelTraining: 'no' } })).toEqual([
      'disclosures',
    ]);
  });
});
