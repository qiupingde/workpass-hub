import { render } from '@react-email/components';

import type {
  EmailConfigs,
  EmailMessage,
  EmailProvider,
  EmailSendResult,
} from '.';

/**
 * Cloudflare Email Service provider configs
 * @docs https://developers.cloudflare.com/email-service/get-started/send-emails/
 */
export interface CloudflareEmailConfigs extends EmailConfigs {
  apiToken: string;
  accountId: string;
  defaultFrom?: string;
}

/**
 * Cloudflare Email Service provider implementation
 * Uses the REST API: POST /client/v4/accounts/{account_id}/email/sending/send
 */
export class CloudflareEmailProvider implements EmailProvider {
  readonly name = 'cloudflare';
  configs: CloudflareEmailConfigs;

  constructor(configs: CloudflareEmailConfigs) {
    this.configs = configs;
  }

  async sendEmail(email: EmailMessage): Promise<EmailSendResult> {
    try {
      const from = email.from || this.configs.defaultFrom || '';
      const to = email.to;

      let html = email.html;
      if (email.react) {
        html = await render(email.react);
      }

      const body: Record<string, any> = {
        from,
        to,
        subject: email.subject,
      };

      if (email.cc) body.cc = email.cc;
      if (email.bcc) body.bcc = email.bcc;
      if (email.replyTo) body.reply_to = email.replyTo;
      if (html) body.html = html;
      if (email.text) body.text = email.text;
      if (!html && !email.text) body.text = '';

      const url = `https://api.cloudflare.com/client/v4/accounts/${this.configs.accountId}/email/sending/send`;

      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.configs.apiToken}`,
        },
        body: JSON.stringify(body),
      });

      const data: any = await resp.json().catch(() => ({}));

      if (!resp.ok || data.success === false) {
        const errMsg =
          data?.errors?.[0]?.message ||
          data?.messages?.[0] ||
          `Request failed (${resp.status})`;
        return {
          success: false,
          statusCode: resp.status,
          error: errMsg,
          provider: this.name,
        };
      }

      const recipients = [
        ...(Array.isArray(to) ? to : [to]),
        ...(Array.isArray(email.cc) ? email.cc : email.cc ? [email.cc] : []),
        ...(Array.isArray(email.bcc)
          ? email.bcc
          : email.bcc
            ? [email.bcc]
            : []),
      ];
      const statuses = ['delivered', 'queued', 'permanent_bounces'] as const;
      const result = data?.result ?? {};
      const deliveries = recipients.map((recipient) => {
        const key = statuses.find(
          (key) => Array.isArray(result[key]) && result[key].includes(recipient)
        );
        return {
          recipient,
          status:
            key === 'permanent_bounces'
              ? ('bounced' as const)
              : (key ?? ('unknown' as const)),
        };
      });
      const success = deliveries.every(
        (item) => item.status === 'delivered' || item.status === 'queued'
      );
      return {
        success,
        deliveries,
        error: success ? undefined : 'Recipient delivery failed or unknown',
        provider: this.name,
      };
    } catch (error) {
      return {
        success: false,
        error: 'Request outcome unknown',
        provider: this.name,
      };
    }
  }
}

/**
 * Create Cloudflare Email provider with configs
 */
export function createCloudflareEmailProvider(
  configs: CloudflareEmailConfigs
): CloudflareEmailProvider {
  return new CloudflareEmailProvider(configs);
}
