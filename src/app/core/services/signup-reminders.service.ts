import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, PagedResult } from './api.service';

/**
 * "Finish signing up" reminders — backend contract of 2026-12-06.
 *
 * Two audiences:
 * - `not_registered`: phones that installed HAYAI or HAYAI Partner and never
 *   made an account. The apps only start reporting installs from the builds
 *   shipped after that date, so this audience starts at zero.
 * - `unfinished_signups`: Google / Facebook / Apple sign-ups that stopped at
 *   Complete Profile (no phone yet).
 *
 * Nobody gets two reminders within 24 hours, by hand or automatic: the server
 * skips them and says how many it skipped.
 */
export type ReminderAudience = 'not_registered' | 'unfinished_signups';
export const REMINDER_AUDIENCES: ReminderAudience[] = ['not_registered', 'unfinished_signups'];

export interface AudienceSummary {
  total: number;
  /** Allowed notifications, so a push can reach them. */
  reachable: number;
  new_last_7_days: number;
  reminded: number;
}

export interface SignupReminderSummary {
  not_registered: AudienceSummary & {
    by_app?: Record<string, number>;
    by_platform?: Record<string, number>;
  };
  unfinished_signups: AudienceSummary;
  reminders_last_7_days: { auto: number; manual: number };
  automatic: {
    enabled: boolean;
    /** The platform setting that switches it, `notifications.signup_reminders`. */
    setting_key: string;
    first_after_hours: number;
    second_after_hours: number;
    max_age_days: number;
    min_gap_hours: number;
    /** `HH:mm-HH:mm`, in `timezone`. */
    sends_between: string;
    timezone: string;
  };
}

/** An install nobody signed up on. No name, phone or email exists for it. */
export interface AppInstall {
  id: number;
  app: 'patient' | 'partner' | string;
  platform: 'android' | 'ios' | string;
  app_version: string | null;
  app_build: number | null;
  locale: string | null;
  has_push: boolean;
  first_seen_at: string | null;
  last_seen_at: string | null;
  reminders_count: number;
  last_reminded_at: string | null;
}

export interface UnfinishedSignup {
  /** The user id: opens the user page. */
  id: number;
  name: string | null;
  email: string | null;
  user_type: string | null;
  sign_in_providers: string[];
  signed_up_at: string | null;
  last_seen_at: string | null;
  has_push: boolean;
  reminders_count: number;
  last_reminded_at: string | null;
}

export interface InstallsQuery {
  page?: number;
  per_page?: number;
  app?: 'patient' | 'partner';
  platform?: 'android' | 'ios';
  reachable?: 1;
}

export interface UnfinishedQuery {
  page?: number;
  per_page?: number;
  search?: string;
  reachable?: 1;
}

/** Title and body go together or not at all; without them each person gets the standard text in their app language. */
export interface SendReminderRequest {
  audiences: ReminderAudience[];
  /** Only these rows of `not_registered`; without it, the whole audience. */
  install_ids?: number[];
  /** Only these rows of `unfinished_signups`; without it, the whole audience. */
  user_ids?: number[];
  title?: string;
  body?: string;
}

export interface SendReminderOutcome {
  sent: number;
  skipped_recently_reminded: number;
  unreachable: number;
}

export type SendReminderResult = Partial<Record<ReminderAudience, SendReminderOutcome>>;

const BASE = '/admin/notifications/signup-reminders';

@Injectable({ providedIn: 'root' })
export class SignupRemindersService {
  private api = inject(ApiService);

  summary(): Observable<SignupReminderSummary> {
    return this.api.get<SignupReminderSummary>(`${BASE}/summary`);
  }

  installs(query: InstallsQuery): Observable<PagedResult<AppInstall>> {
    return this.api.getPaged<AppInstall>(`${BASE}/installs`, query);
  }

  unfinished(query: UnfinishedQuery): Observable<PagedResult<UnfinishedSignup>> {
    return this.api.getPaged<UnfinishedSignup>(`${BASE}/unfinished-signups`, query);
  }

  send(body: SendReminderRequest): Observable<SendReminderResult> {
    return this.api.post<SendReminderResult>(`${BASE}/send`, body);
  }
}
