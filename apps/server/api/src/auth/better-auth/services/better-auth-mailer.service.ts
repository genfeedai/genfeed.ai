import { createHash } from 'node:crypto';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { isSafeBrowserAuthCallbackURL } from '@genfeedai/auth-client/callback';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
} from '@genfeedai/helpers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type {
  IBetterAuthMagicLinkParams,
  IBetterAuthResetPasswordParams,
  IBetterAuthVerificationEmailParams,
} from '../better-auth.types';

export function resolveBrowserAuthActionUrl(
  actionUrl: string,
  appUrl: string | undefined,
): string {
  try {
    const action = new URL(actionUrl);
    const supportedProtocols = new Set(['http:', 'https:']);
    if (!supportedProtocols.has(action.protocol)) {
      return actionUrl;
    }

    let app: URL | null = null;
    if (appUrl) {
      try {
        const parsedApp = new URL(appUrl);
        if (supportedProtocols.has(parsedApp.protocol)) {
          app = parsedApp;
        }
      } catch {
        app = null;
      }
    }

    const allowedCallbackPathnames = action.pathname.includes(
      '/reset-password/',
    )
      ? [APP_ROUTES.ROOT, APP_ROUTES.RESET_PASSWORD]
      : [APP_ROUTES.ROOT];
    for (const callbackParam of [
      'callbackURL',
      'newUserCallbackURL',
      'errorCallbackURL',
    ]) {
      const callbackURL = action.searchParams.get(callbackParam);
      if (!callbackURL) {
        continue;
      }

      if (
        !isSafeBrowserAuthCallbackURL(
          callbackURL,
          app?.origin ?? action.origin,
          allowedCallbackPathnames,
        )
      ) {
        action.searchParams.set(callbackParam, '/');
      }
    }

    if (app) {
      action.protocol = app.protocol;
      action.host = app.host;
    }

    return action.toString();
  } catch {
    return actionUrl;
  }
}

const AUTH_LINK_CORRELATION_ID_LENGTH = 12;

/**
 * One-way correlation id for a delivered auth link.
 *
 * The plaintext token in a magic-link / reset URL is a bearer credential —
 * whoever reads it can complete the action. It must therefore never reach a log
 * sink, including under `NODE_ENV=development`: dev logs still flow through file
 * and shared console transports, so "development" is not a privacy boundary.
 * A truncated SHA-256 digest keeps the only thing operators actually need — the
 * ability to tie a delivery log line to one specific issuance — while being
 * useless as a credential and non-reversible back to the token.
 */
export function buildAuthLinkCorrelationId(token: string): string {
  return createHash('sha256')
    .update(token)
    .digest('hex')
    .slice(0, AUTH_LINK_CORRELATION_ID_LENGTH);
}

/**
 * Delivers Better Auth transactional emails through the notifications service
 * and waits for Resend acceptance before Better Auth reports success.
 */
@Traced()
@Injectable()
export class BetterAuthMailerService {
  private readonly context = { service: BetterAuthMailerService.name };

  constructor(
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
    private readonly logger: LoggerService,
  ) {}

  async sendMagicLink({
    email,
    metadata,
    token,
    url,
  }: IBetterAuthMagicLinkParams): Promise<void> {
    const purpose = metadata?.intent === 'signup' ? 'sign-up' : 'sign-in';
    const actionUrl = this.resolveActionUrl(url);
    const subject =
      purpose === 'sign-up'
        ? 'Your Genfeed.ai sign-up link'
        : 'Your Genfeed.ai sign-in link';
    const html = this.buildMagicLinkHtml(actionUrl, purpose);

    const linkId = buildAuthLinkCorrelationId(token);
    const emailDomain = email.split('@')[1] ?? 'unknown';
    try {
      await this.notificationsService.deliverEmail({
        html,
        idempotencyKey: `auth/magic-link/${linkId}`,
        subject,
        to: email,
      });
    } catch (error) {
      // Development stores the plaintext token in `auth_tokens.identifier` so
      // operators can finish sign-in without a working mailer. Swallow the
      // provider failure so Better Auth still reports success; never log the
      // action URL or token.
      if (this.configService.isDevelopment) {
        this.logger.warn(
          'Magic-link email delivery failed in development; token is stored',
          {
            ...this.context,
            emailDomain,
            linkId,
          },
        );
        return;
      }
      throw error;
    }

    // Log delivery without the recipient address (PII) — just the domain — and
    // without the action URL, which carries the bearer token.
    this.logger.log('Magic-link email accepted', {
      ...this.context,
      emailDomain,
      linkId,
    });
  }

  async sendVerificationEmail({
    token,
    url,
    user,
  }: IBetterAuthVerificationEmailParams): Promise<void> {
    const subject = 'Verify your Genfeed.ai email';
    const html = this.buildVerificationEmailHtml(this.resolveActionUrl(url));

    const linkId = buildAuthLinkCorrelationId(token);
    await this.notificationsService.deliverEmail({
      html,
      idempotencyKey: `auth/verification/${linkId}`,
      subject,
      to: user.email,
    });

    this.logger.log('Verification email accepted', {
      ...this.context,
      emailDomain: user.email.split('@')[1] ?? 'unknown',
      linkId,
    });
  }

  /**
   * Tells the owner of an existing account that someone tried to sign up with
   * their address. The sign-up response itself is identical to a new address,
   * so this email is the only signal. It carries no token, only the sign-in
   * page, and is deduplicated per address and hour so a caller cannot use it to
   * flood an inbox. Delivery failures are logged, never thrown, so they cannot
   * change what the sign-up route answers.
   */
  async sendExistingAccountNotice({ email }: { email: string }): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const addressId = createHash('sha256')
      .update(normalizedEmail)
      .digest('hex')
      .slice(0, 16);
    const hourBucket = new Date().toISOString().slice(0, 13);

    try {
      const loginUrl = new URL(
        APP_ROUTES.LOGIN,
        this.configService.get('GENFEEDAI_APP_URL'),
      ).toString();
      await this.notificationsService.deliverEmail({
        html: this.buildExistingAccountHtml(loginUrl),
        idempotencyKey: `auth/existing-account/${addressId}/${hourBucket}`,
        subject: 'You already have a Genfeed.ai account',
        to: normalizedEmail,
      });
    } catch {
      this.logger.warn('Existing-account email delivery failed', {
        ...this.context,
        emailDomain: normalizedEmail.split('@')[1] ?? 'unknown',
      });
    }
  }

  async sendResetPassword({
    token,
    url,
    user,
  }: IBetterAuthResetPasswordParams): Promise<void> {
    const subject = 'Reset your Genfeed.ai password';
    const actionUrl = this.resolveActionUrl(url);
    const html = this.buildResetPasswordHtml(actionUrl);

    const linkId = buildAuthLinkCorrelationId(token);
    await this.notificationsService.deliverEmail({
      html,
      idempotencyKey: `auth/password-reset/${linkId}`,
      subject,
      to: user.email,
    });

    this.logger.log('Password reset email accepted', {
      ...this.context,
      emailDomain: user.email.split('@')[1] ?? 'unknown',
      linkId,
    });
  }

  private resolveActionUrl(url: string): string {
    return resolveBrowserAuthActionUrl(
      url,
      this.configService.get('GENFEEDAI_APP_URL'),
    );
  }

  private buildMagicLinkHtml(
    url: string,
    purpose: 'sign-in' | 'sign-up',
  ): string {
    const isSignUp = purpose === 'sign-up';

    return buildSystemEmailHtml({
      action: { label: isSignUp ? 'Create account' : 'Sign in', url },
      bodyHtml: buildSystemEmailParagraph(
        isSignUp
          ? 'Click the button below to create your account. This link expires shortly and can only be used once.'
          : 'Click the button below to sign in. This link expires shortly and can only be used once.',
      ),
      fallbackUrl: url,
      footerNote: isSignUp
        ? 'If you did not create a Genfeed.ai account, you can safely ignore this email.'
        : 'If you did not request this sign-in link, you can safely ignore this email.',
      preheader: isSignUp
        ? 'Use this one-time link to create your Genfeed.ai account.'
        : 'Use this one-time link to sign in to Genfeed.ai.',
      title: isSignUp
        ? 'Create your Genfeed.ai account'
        : 'Sign in to Genfeed.ai',
    });
  }

  private buildVerificationEmailHtml(url: string): string {
    return buildSystemEmailHtml({
      action: { label: 'Verify email', url },
      bodyHtml: buildSystemEmailParagraph(
        'Click the button below to verify your email address and finish securing your Genfeed.ai account.',
      ),
      fallbackUrl: url,
      footerNote:
        'If you did not create a Genfeed.ai account, you can safely ignore this email.',
      preheader: 'Verify your email address for Genfeed.ai.',
      title: 'Verify your email',
    });
  }

  private buildExistingAccountHtml(url: string): string {
    return buildSystemEmailHtml({
      action: { label: 'Sign in', url },
      bodyHtml: buildSystemEmailParagraph(
        'Someone tried to create a Genfeed.ai account with this email address. You already have one, so nothing changed. Sign in, or reset your password from the sign-in page if you forgot it.',
      ),
      fallbackUrl: url,
      footerNote:
        'If this was not you, you can safely ignore this email. Your account and password are unchanged.',
      preheader: 'You already have a Genfeed.ai account.',
      title: 'You already have an account',
    });
  }

  private buildResetPasswordHtml(url: string): string {
    return buildSystemEmailHtml({
      action: { label: 'Reset password', url },
      bodyHtml: buildSystemEmailParagraph(
        'Click the button below to choose a new Genfeed.ai password. This link expires shortly and can only be used once.',
      ),
      fallbackUrl: url,
      footerNote:
        'If you did not request a Genfeed.ai password reset, you can safely ignore this email.',
      preheader: 'Choose a new password for your Genfeed.ai account.',
      title: 'Reset your password',
    });
  }
}
