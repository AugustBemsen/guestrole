import { AccountController } from './account.controller';
import { AccountDeletionService } from './account-deletion.service';
import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EmailsModule } from '../emails/emails.module';
import { AUTH_CONFIG, type AuthConfig, authConfigFromEnv } from './auth.config';
import { AuthController } from './auth.controller';
import { CreatorAuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

const config = authConfigFromEnv();

@Global()
@Module({
  imports: [
    EmailsModule,
    JwtModule.register({ secret: config.jwtSecret, signOptions: { algorithm: 'HS256' } }),
  ],
  controllers: [AuthController, AccountController],
  providers: [
    { provide: AUTH_CONFIG, useValue: config satisfies AuthConfig },
    AuthService,
    AccountDeletionService,
    CreatorAuthGuard,
  ],
  exports: [AUTH_CONFIG, AuthService, CreatorAuthGuard],
})
export class AuthModule {}
