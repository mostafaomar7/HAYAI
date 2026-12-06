import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, PagedResult } from './api.service';

/** Login flag — whether the account can sign in at all. */
export type AccountStatus = 'active' | 'blocked';

/**
 * Approval lifecycle of a provider record. Distinct from `AccountStatus`:
 * a provider can be `approved` yet blocked, or `pending` yet able to sign in.
 */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'blocked' | 'closed';

/**
 * The plan an account currently resolves to, and the module keys it opens.
 * Every patient now carries one; providers gained the same shape.
 */
export interface PlanStatus {
  status: string;
  is_active: boolean;
  plan_name: string | null;
  plan_id: number | null;
  plan_type?: string;
  /** Both `null` on the default plan — it has no term. Render "Default plan". */
  started_at: string | null;
  ends_at: string | null;
  enabled_module_keys: string[];
  modules?: { key: string; name: string; limit: number | null }[];
}

export interface BaseUserListItem {
  id: number;
  name: string;
  email: string | null;
  phone?: string | null;
  profile_image?: string | null;
  logo?: string | null;
  created_at: string;
}

/** Patients and tourists have no approval flow — `status` is the login flag. */
export interface PatientItem extends BaseUserListItem {
  status: AccountStatus;
  governate: string | null;
  gender: 'male' | 'female' | null;
  /** Present on the detail payload; the list may omit it. */
  plan_status?: PlanStatus | null;
  /** The server's own answer to "moved off the default plan?". */
  has_plan_exception?: boolean;
  /** Where the account was made (2026-11-26): the app, or a website request. */
  signup_source?: 'app' | 'website' | string | null;
  has_password?: boolean;
}

/** What an admin recorded after confirming the tourist lives abroad. */
export interface TouristVerification {
  verified: boolean;
  verified_at: string | null;
  /** Admin user id. */
  verified_by: number | null;
  note: string | null;
}

export interface TouristItem extends BaseUserListItem {
  status: AccountStatus;
  gender: 'male' | 'female' | null;
  /** Dialling code, kept apart from the number so wa.me can join them. */
  country_code?: string | null;
  nationality?: string | null;
  nationality_code?: string | null;
  residence?: string | null;
  residence_country?: string | null;
  verification?: TouristVerification;
  /** Since 2026-11-01: the Tourist Plan unless an admin moved them. */
  plan_status?: PlanStatus | null;
  has_plan_exception?: boolean;
}

/**
 * Providers carry both states: `status` is the approval lifecycle and
 * `account_status` is the login flag.
 */
export interface ProviderItem extends BaseUserListItem {
  /**
   * The owning account's id. Provider rows are keyed by organization / facility
   * / doctor id, which is NOT a user id — the activity endpoints need one or
   * the other, and this saves passing `id_type` around.
   */
  user_id?: number | null;
  status: ApprovalStatus;
  account_status: AccountStatus;
  is_approved: boolean;
  rejection_reason: string | null;
  plan: { id: number; name: string } | null;
  type?: string;
  org_type?: string;
}

export interface DoctorItem extends ProviderItem {
  role: string | null;
  specialty: string | null;
  subspecialty: string | null;
  /** The admin-set third line on the verification card the app shows. */
  credentials_verified?: boolean;
  credentials_verified_note_en?: string | null;
  credentials_verified_note_ar?: string | null;
  credentials_verified_at?: string | null;
  /** Map pin (2026-12-04). The patient app opens Maps only at a pin. */
  location_text?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  has_pin?: boolean;
}

export interface PasswordResetResult {
  user: { id: number; name: string; phone: string | null; email: string | null; user_type: string };
  /** Shown once and never retrievable again. */
  password: string;
  generated: boolean;
  must_change_password: boolean;
  sessions_revoked: boolean;
}

/**
 * What a delete did. The backend decides which, not the caller.
 *
 * `deleted` — a patient or tourist, gone completely.
 * `erased`  — a provider: closed for good and wiped of name, email, phone and
 *             photo, but its row stays so the orders and records of the
 *             patients who used it are not orphaned.
 */
export interface AccountDeleteResult {
  user_id: number;
  mode: 'deleted' | 'erased';
  /**
   * What kept the account from being removed outright, keyed by what the rows
   * are: `{"patient_doctor_requests": 3, "medical_orders": 1}`. Null on a
   * `deleted`. The sum is what to tell the admin — the table names are the
   * API's own and mean nothing to them.
   */
  kept_records?: Record<string, number> | null;
}

export type UserResource =
  | 'patients'
  | 'tourists'
  | 'doctors'
  | 'hospitals'
  /**
   * A hospital profile tagged `facility_type: "senior_care"`. Same row shape,
   * same actions, its own path segment and its own section — never folded
   * into the hospitals list.
   */
  | 'senior-care'
  | 'clinics'
  | 'pharmacies'
  | 'labs'
  | 'medical-issuance'
  | 'home-care'
  | 'physical-therapy'
  | 'employment-offices'
  | 'medical-devices';

/** Only these two expose the dedicated block/unblock endpoints. */
export type BlockableResource = Extract<UserResource, 'patients' | 'tourists'>;

export interface UserListQuery {
  page?: number;
  per_page?: number;
  search?: string;
  /** Patients/tourists: an `AccountStatus`. Providers: an `ApprovalStatus`. */
  status?: string;
  /** Providers only — filters the login flag. */
  account_status?: string;
  // patient
  governate?: string;
  gender?: string;
  // doctor
  doctor_role_id?: number;
  specialty_id?: number;
  subspecialty_id?: number;
  /** `0`: doctors the patient app cannot open in Maps yet. */
  has_pin?: 0 | 1;
  // provider
  plan_id?: number;
  /** Tourists only: `'false'` is the verification queue. Anything else is a 422. */
  verified?: 'true' | 'false';
  /** Patients only (2026-11-26). */
  signup_source?: 'app' | 'website';
}

@Injectable({ providedIn: 'root' })
export class UsersService {
  private api = inject(ApiService);

  list<T = ProviderItem>(resource: UserResource, query: UserListQuery = {}): Observable<PagedResult<T>> {
    return this.api.getPaged<T>(`/admin/${resource}`, query);
  }

  /**
   * Records that an admin confirmed the tourist lives abroad. Both fields are
   * optional; Egypt is refused, because someone living in Egypt needs a patient
   * account rather than a tourist one. Returns the updated row.
   */
  verifyTourist(
    id: number,
    body: { residence_country?: string; note?: string } = {}
  ): Observable<TouristItem> {
    return this.api.post<TouristItem>(`/admin/tourists/${id}/verify`, body);
  }

  /** Withdraws a verification; the tourist returns to the queue. */
  unverifyTourist(id: number, body: { note?: string } = {}): Observable<TouristItem> {
    return this.api.post<TouristItem>(`/admin/tourists/${id}/unverify`, body);
  }

  get<T = ProviderItem>(resource: UserResource, id: number): Observable<T> {
    return this.api.get<T>(`/admin/${resource}/${id}`);
  }

  /**
   * Writes the login flag on a provider. `blocked` revokes their tokens, so
   * the session ends immediately. The response reports the resulting state
   * under `account_status` — `status` is the approval lifecycle.
   *
   * `inactive` is still accepted by the backend as a legacy alias for
   * `blocked`; we always send the explicit value.
   */
  setStatus(
    resource: UserResource,
    id: number,
    status: AccountStatus
  ): Observable<{ id: number; account_status: AccountStatus }> {
    return this.api.patch<{ id: number; account_status: AccountStatus }>(
      `/admin/${resource}/${id}/status`,
      { status }
    );
  }

  /** Blocks a patient/tourist — the backend also revokes their tokens. */
  /**
   * Issues a new password for any account type. `id` is the users.id — not the
   * organization / facility / doctor id a provider list hands out.
   *
   * The password comes back once and is stored nowhere; calling again produces a
   * different one. Every session of that account is signed out.
   */
  resetPassword(userId: number, password?: string): Observable<PasswordResetResult> {
    return this.api.post<PasswordResetResult>(
      `/admin/users/${userId}/reset-password`,
      password ? { password } : {}
    );
  }

  block(resource: BlockableResource, id: number): Observable<{ id: number; status: AccountStatus }> {
    return this.api.post<{ id: number; status: AccountStatus }>(`/admin/${resource}/${id}/block`);
  }

  unblock(resource: BlockableResource, id: number): Observable<{ id: number; status: AccountStatus }> {
    return this.api.post<{ id: number; status: AccountStatus }>(`/admin/${resource}/${id}/unblock`);
  }

  /**
   * The third line on a doctor's verification card in the app: "verified by
   * HAYAI", with a note. It is an admin judgement, not something the doctor
   * can set, so it lives here and nowhere else.
   *
   * Both notes or neither — the API returns 422 for one language alone, since
   * a card that reads in English and is blank in Arabic is worse than the
   * default line it falls back to.
   */
  setCredentialsVerification(
    doctorId: number,
    body: { credentials_verified: boolean; credentials_verified_note_en?: string; credentials_verified_note_ar?: string }
  ): Observable<DoctorItem> {
    return this.api.patch<DoctorItem>(`/admin/doctors/${doctorId}/credentials-verification`, body);
  }

  setPlan<T = ProviderItem>(resource: UserResource, id: number, planId: number): Observable<T> {
    return this.api.patch<T>(`/admin/${resource}/${id}/plan`, { plan_id: planId });
  }

  /**
   * Deletes an account for good. There is no undo and no unblock afterwards.
   *
   * `confirm: 'DELETE'` is required by the API and refused without it — the
   * body is the second lock, after the typed confirmation in the UI, so a
   * mis-aimed request cannot delete anyone on its own.
   *
   * `resource` takes the same id the page it sits on already reads: the user
   * id for a patient or tourist, the doctor id, the facility or organization
   * id for a provider. `users` works for any account by its user id.
   */
  deleteAccount(resource: UserResource | 'users', id: number): Observable<AccountDeleteResult> {
    return this.api.delete<AccountDeleteResult>(`/admin/${resource}/${id}`, {
      body: { confirm: 'DELETE' }
    });
  }

  /**
   * Drops an account's per-record plan so it falls back to the default for its
   * type. Only meaningful where a default exists — today that is patients.
   */
  clearPlan<T = ProviderItem>(resource: UserResource, id: number): Observable<T> {
    return this.api.delete<T>(`/admin/${resource}/${id}/plan`);
  }
}
