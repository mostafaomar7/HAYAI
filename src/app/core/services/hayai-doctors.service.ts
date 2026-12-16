import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, shareReplay } from 'rxjs';
import { ApiService, PagedResult } from './api.service';

/**
 * HAYAI Doctors — specialty care teams that existing doctors join from their
 * own account. Backend contract of 2026-12-09 (phase 1A), OpenAPI
 * `hayai-doctors-openapi-2026-12-14.json`.
 *
 * Everything is under `/admin/hayai-doctors`. Areas: `hayai_doctors`
 * (specialties, applications, members) and `hayai_doctors_coordination`
 * (the request queue). Times on these endpoints are Cairo wall-clock
 * `"Y-m-d H:i"` strings and are sent back the same way, never converted.
 *
 * No admin role reads a patient's medical data here: coordination rows are
 * metadata only, by design on the server.
 */

const BASE = '/admin/hayai-doctors';

// ------------------------------------------------------------------ lookups

export interface HdLookup {
  key: string;
  name_en: string;
  name_ar: string;
  name?: string;
  /** Data types only. */
  available?: boolean;
}

export type HdLookupList =
  | 'capabilities' | 'placements' | 'package_types' | 'data_types' | 'roles'
  | 'membership_statuses' | 'application_statuses' | 'request_statuses'
  | 'availability' | 'age_groups' | 'consultation_types'
  | 'eligible_user_types' | 'doctor_grades';

export type HdLookups = Partial<Record<HdLookupList, HdLookup[]>> & Record<string, HdLookup[] | undefined>;

// -------------------------------------------------------------- specialties

export interface HdRequiredDocument {
  key: string;
  name_en: string;
  name_ar: string;
  required: boolean;
}

export interface HdCapability extends HdLookup { enabled: boolean; }

export interface HdTeam {
  id: number;
  care_specialty_id?: number;
  name_en: string;
  name_ar: string;
  is_active: boolean;
  members_count?: number;
}

export interface HdSpecialty {
  id: number;
  key: string;
  name_en: string;
  name_ar: string;
  team_name_en: string | null;
  team_name_ar: string | null;
  description_en: string | null;
  description_ar: string | null;
  icon_path: string | null;
  icon_url: string | null;
  sort_order: number;
  is_active: boolean;
  registration_open: boolean;
  patient_visible: boolean;
  eligible_user_types: string[];
  eligible_specialty_codes: string[];
  eligible_role_codes: string[];
  required_qualifications_en: string | null;
  required_qualifications_ar: string | null;
  required_documents: HdRequiredDocument[];
  capabilities: HdCapability[];
  placements: HdLookup[];
  free_initial_service_en: string | null;
  free_initial_service_ar: string | null;
  paid_follow_up_en: string | null;
  paid_follow_up_ar: string | null;
  monitoring_staffed: boolean;
  slot_minutes: number | null;
  buffer_minutes: number | null;
  doctor_share_percent: number | null;
  terms_version: string | null;
  terms_en: string | null;
  terms_ar: string | null;
  active_members_count: number;
  open_applications_count: number;
  open_requests_count: number;
  teams?: HdTeam[];
  updated_at?: string | null;
  created_at?: string | null;
}

/** What create / edit accept. `capabilities` is a map, not the list the API returns. */
export type HdSpecialtyBody = Partial<Omit<HdSpecialty,
  'id' | 'capabilities' | 'placements' | 'teams' | 'icon_path' | 'icon_url' | 'is_active' | 'registration_open' |
  'patient_visible' | 'active_members_count' | 'open_applications_count' | 'open_requests_count' | 'updated_at' | 'created_at'
>> & {
  capabilities?: Record<string, boolean>;
  placements?: string[];
};

export type HdSwitch = 'is_active' | 'registration_open' | 'patient_visible';
export const HD_SWITCHES: HdSwitch[] = ['is_active', 'registration_open', 'patient_visible'];

export interface HdDoctorBrief {
  id: number;
  user_id?: number | null;
  name: string;
  profile_image?: string | null;
  specialty?: string | null;
  subspecialty?: string | null;
  grade?: string | null;
  job_title?: string | null;
  years_of_experience?: number | null;
}

export interface HdInvitation {
  id: number;
  doctor: HdDoctorBrief;
  message: string | null;
  invited_at: string;
}

export interface HdInviteResult {
  invited: number[];
  skipped_members: number[];
}

// ------------------------------------------------------------- applications

export type HdApplicationStatus =
  | 'pending_review' | 'missing_documents' | 'interview_required' | 'approved' | 'rejected' | 'withdrawn';
/** `open` is a filter only: every status that is still being decided. */
export const HD_APPLICATION_TABS = ['open', 'pending_review', 'missing_documents', 'interview_required', 'approved', 'rejected', 'withdrawn'] as const;
export const HD_OPEN_APPLICATION: HdApplicationStatus[] = ['pending_review', 'missing_documents', 'interview_required'];

export interface HdSpecialtyBrief {
  id: number;
  key?: string;
  name_en: string;
  name_ar: string;
  name?: string;
}

export interface HdShift {
  id?: number;
  /** 0 = Sunday. */
  day_of_week: number;
  /** "HH:mm". */
  start_time: string;
  end_time: string;
  crosses_midnight?: boolean;
}

export interface HdPrice {
  consultation_type: string;
  amount: number;
  currency?: string;
}

export interface HdApplicationDocument {
  id: number;
  key?: string | null;
  name?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  size?: number | null;
  url: string;
  uploaded_at?: string | null;
}

export interface HdApplication {
  id: number;
  status: HdApplicationStatus;
  status_label?: string | null;
  headline?: string | null;
  specialty: HdSpecialtyBrief;
  doctor: HdDoctorBrief;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: { id: number; name: string } | null;
  created_at?: string | null;
  // details
  profile?: Record<string, unknown> | null;
  specialty_qualifications?: string | null;
  years_in_field?: number | null;
  cases_handled?: number | null;
  case_types?: string[] | string | null;
  age_groups?: string[] | null;
  consultation_types?: string[] | null;
  online_follow_up?: boolean | null;
  max_daily_requests?: number | null;
  max_active_cases?: number | null;
  schedule?: HdShift[] | null;
  prices?: HdPrice[] | null;
  packages?: unknown[] | null;
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  requested_documents?: { key: string; name: string }[] | null;
  admin_note?: string | null;
  rejection_reason?: string | null;
  interview_at?: string | null;
  interview_note?: string | null;
  documents?: HdApplicationDocument[] | null;
}

export type HdRole = 'member' | 'team_leader' | 'medical_supervisor';

export interface HdApproveBody {
  care_team_id?: number | null;
  role?: HdRole | null;
  max_daily_requests?: number | null;
  max_active_cases?: number | null;
  display_title_en?: string | null;
  display_title_ar?: string | null;
  admin_note?: string | null;
}

// ---------------------------------------------------------------- members

export type HdMembershipStatus = 'active' | 'suspended' | 'ended';

export interface HdMembership {
  id: number;
  doctor: HdDoctorBrief;
  specialty: HdSpecialtyBrief;
  team: { id: number; name_en: string; name_ar: string } | null;
  role: HdRole;
  role_label?: string | null;
  status: HdMembershipStatus | string;
  status_label?: string | null;
  availability_status: string;
  availability_status_label?: string | null;
  on_shift?: boolean;
  new_requests?: number;
  active_patients?: number;
  max_daily_requests: number | null;
  max_active_cases: number | null;
  display_title_en: string | null;
  display_title_ar: string | null;
  display_title?: string | null;
  prices: HdPrice[];
  joined_at?: string | null;
  suspended_at?: string | null;
  suspension_reason?: string | null;
  ended_at?: string | null;
  end_reason?: string | null;
  shifts?: HdShift[];
}

export interface HdMembershipBody {
  max_daily_requests?: number | null;
  max_active_cases?: number | null;
  care_team_id?: number | null;
  role?: HdRole;
  display_title_en?: string | null;
  display_title_ar?: string | null;
  prices?: { consultation_type: string; amount: number }[];
}

export interface HdShiftWeek {
  timezone: string;
  shifts: HdShift[];
}

export interface HdLeave {
  id: number;
  starts_at: string;
  ends_at: string;
  type: 'planned' | 'emergency';
  type_label?: string | null;
  reason: string | null;
  status?: string | null;
  status_label?: string | null;
  cancelled_at?: string | null;
  created_at?: string | null;
}

export interface HdAudit {
  id?: number;
  action: string;
  actor: { id: number; name: string } | null;
  actor_role: 'doctor' | 'admin' | string;
  before: unknown;
  after: unknown;
  created_at: string;
}

// ------------------------------------------------------------ coordination

export interface HdAssignment {
  membership_id?: number | null;
  doctor?: HdDoctorBrief | null;
  source?: string | null;
  source_label?: string | null;
  reason?: string | null;
  from?: string | null;
  to?: string | null;
}

/** Metadata only: no intake, no clinical data, by design. */
export interface HdCoordinationRequest {
  id: number;
  status: string;
  status_label?: string | null;
  specialty: HdSpecialtyBrief;
  patient: { id: number; name: string } | null;
  holder: { membership_id: number; doctor: HdDoctorBrief } | null;
  placement?: string | HdLookup | null;
  assignments?: HdAssignment[];
  created_at: string;
  assigned_at?: string | null;
  accepted_at?: string | null;
  first_human_response_at?: string | null;
  closed_at?: string | null;
  closed_by?: { id: number; name: string } | string | null;
}

// ------------------------------------------------------------------ errors

/** The `error_code` the server put on a refusal, if any. */
export function hdErrorCode(err: unknown): string | null {
  const e = err as { error?: { error_code?: string } };
  return e?.error?.error_code ?? null;
}

/** 422 field errors flattened to the first message per field, or null. */
export function hdFieldErrors(err: unknown): Record<string, string> | null {
  const e = err as { status?: number; error?: { errors?: Record<string, string[] | string> } };
  if (e?.status !== 422 || !e.error?.errors) return null;
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.error.errors)) flat[k] = Array.isArray(v) ? v[0] : String(v);
  return Object.keys(flat).length ? flat : null;
}

/** The server's own sentence, or the given i18n key. */
export function hdMessage(err: unknown, fallback: string): string {
  return (err as { error?: { message?: string } })?.error?.message || fallback;
}

// ------------------------------------------------------------------ dates

/** Cairo `"Y-m-d H:i"` from the API → `datetime-local` value. Same wall clock. */
export function cairoToInput(v: string | null | undefined): string {
  if (!v) return '';
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(v);
  return m ? `${m[1]}T${m[2]}` : '';
}

/** `datetime-local` value → Cairo `"Y-m-d H:i"`, or null. No timezone maths: the admin types Cairo time. */
export function inputToCairo(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v);
  return m ? `${m[1]} ${m[2]}` : null;
}

// ----------------------------------------------------------------- service

@Injectable({ providedIn: 'root' })
export class HayaiDoctorsService {
  private api = inject(ApiService);
  private http = inject(HttpClient);

  private lookups$: Observable<HdLookups> | null = null;

  /** Loaded once per session; every select and label reads from it. */
  lookups(): Observable<HdLookups> {
    if (!this.lookups$) this.lookups$ = this.api.get<HdLookups>(`${BASE}/lookups`).pipe(shareReplay(1));
    return this.lookups$;
  }

  /** Drops the cached lookups after a failure, so the next screen retries. */
  resetLookups(): void { this.lookups$ = null; }

  // ---- specialties
  specialties(query: { q?: string | null; is_active?: 0 | 1 | null } = {}): Observable<HdSpecialty[]> {
    return this.api.get<HdSpecialty[]>(`${BASE}/specialties`, query);
  }
  specialty(id: number): Observable<HdSpecialty> { return this.api.get<HdSpecialty>(`${BASE}/specialties/${id}`); }
  createSpecialty(body: HdSpecialtyBody & { key: string; name_en: string; name_ar: string }): Observable<HdSpecialty> {
    return this.api.post<HdSpecialty>(`${BASE}/specialties`, body);
  }
  updateSpecialty(id: number, body: HdSpecialtyBody): Observable<HdSpecialty> {
    return this.api.patch<HdSpecialty>(`${BASE}/specialties/${id}`, body);
  }
  setSwitches(id: number, body: Partial<Record<HdSwitch, boolean>>): Observable<HdSpecialty> {
    return this.api.patch<HdSpecialty>(`${BASE}/specialties/${id}/status`, body);
  }
  uploadIcon(id: number, file: File): Observable<HdSpecialty> {
    const form = new FormData();
    form.append('icon', file);
    return this.api.postMultipart<HdSpecialty>(`${BASE}/specialties/${id}/icon`, form);
  }
  deleteIcon(id: number): Observable<HdSpecialty> { return this.api.delete<HdSpecialty>(`${BASE}/specialties/${id}/icon`); }
  deleteSpecialty(id: number): Observable<unknown> { return this.api.delete(`${BASE}/specialties/${id}`); }

  // ---- teams
  teams(specialtyId: number): Observable<HdTeam[]> { return this.api.get<HdTeam[]>(`${BASE}/specialties/${specialtyId}/teams`); }
  createTeam(specialtyId: number, body: { name_en: string; name_ar: string; is_active: boolean }): Observable<HdTeam> {
    return this.api.post<HdTeam>(`${BASE}/specialties/${specialtyId}/teams`, body);
  }
  updateTeam(id: number, body: Partial<{ name_en: string; name_ar: string; is_active: boolean }>): Observable<HdTeam> {
    return this.api.patch<HdTeam>(`${BASE}/teams/${id}`, body);
  }
  deleteTeam(id: number): Observable<unknown> { return this.api.delete(`${BASE}/teams/${id}`); }

  // ---- invitations
  invitations(specialtyId: number, query: { page?: number; per_page?: number } = {}): Observable<PagedResult<HdInvitation>> {
    return this.api.getPaged<HdInvitation>(`${BASE}/specialties/${specialtyId}/invitations`, query);
  }
  invite(specialtyId: number, body: { doctor_ids: number[]; message?: string | null }): Observable<HdInviteResult> {
    return this.api.post<HdInviteResult>(`${BASE}/specialties/${specialtyId}/invitations`, body);
  }

  // ---- applications
  applications(query: { status?: string | null; care_specialty_id?: number | null; q?: string | null; page?: number; per_page?: number }): Observable<PagedResult<HdApplication>> {
    return this.api.getPaged<HdApplication>(`${BASE}/applications`, query);
  }
  application(id: number): Observable<HdApplication> { return this.api.get<HdApplication>(`${BASE}/applications/${id}`); }
  approve(id: number, body: HdApproveBody): Observable<HdMembership> {
    return this.api.post<HdMembership>(`${BASE}/applications/${id}/approve`, body);
  }
  reject(id: number, reason: string): Observable<HdApplication> {
    return this.api.post<HdApplication>(`${BASE}/applications/${id}/reject`, { reason });
  }
  requestDocuments(id: number, body: { documents: { key: string; name: string }[]; note?: string | null }): Observable<HdApplication> {
    return this.api.post<HdApplication>(`${BASE}/applications/${id}/request-documents`, body);
  }
  requireInterview(id: number, body: { interview_at?: string | null; note?: string | null }): Observable<HdApplication> {
    return this.api.post<HdApplication>(`${BASE}/applications/${id}/require-interview`, body);
  }
  /** Through `HttpClient`, so the auth interceptor adds the Bearer token a plain link would not carry. */
  fetchFile(url: string): Observable<Blob> {
    return this.http.get(url, { responseType: 'blob' });
  }

  // ---- members
  memberships(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdMembership>> {
    return this.api.getPaged<HdMembership>(`${BASE}/memberships`, query);
  }
  membership(id: number): Observable<HdMembership> { return this.api.get<HdMembership>(`${BASE}/memberships/${id}`); }
  updateMembership(id: number, body: HdMembershipBody): Observable<HdMembership> {
    return this.api.patch<HdMembership>(`${BASE}/memberships/${id}`, body);
  }
  suspend(id: number, reason: string): Observable<HdMembership> {
    return this.api.post<HdMembership>(`${BASE}/memberships/${id}/suspend`, { reason });
  }
  reactivate(id: number): Observable<HdMembership> { return this.api.post<HdMembership>(`${BASE}/memberships/${id}/reactivate`); }
  end(id: number, reason: string | null): Observable<HdMembership> {
    return this.api.post<HdMembership>(`${BASE}/memberships/${id}/end`, reason ? { reason } : {});
  }
  setAvailability(id: number, status: string): Observable<HdMembership> {
    return this.api.put<HdMembership>(`${BASE}/memberships/${id}/availability`, { status });
  }
  shifts(id: number): Observable<HdShiftWeek> { return this.api.get<HdShiftWeek>(`${BASE}/memberships/${id}/shifts`); }
  replaceShifts(id: number, shifts: HdShift[]): Observable<HdShiftWeek> {
    return this.api.put<HdShiftWeek>(`${BASE}/memberships/${id}/shifts`, {
      shifts: shifts.map(s => ({ day_of_week: s.day_of_week, start_time: s.start_time, end_time: s.end_time }))
    });
  }
  /** Paged or a plain list: `getPaged` reads either, the contract does not say which. */
  leaves(id: number, query: { page?: number; per_page?: number } = {}): Observable<PagedResult<HdLeave>> {
    return this.api.getPaged<HdLeave>(`${BASE}/memberships/${id}/leaves`, query);
  }
  addLeave(id: number, body: { starts_at: string; ends_at: string; type: 'planned' | 'emergency'; reason?: string | null }): Observable<HdLeave> {
    return this.api.post<HdLeave>(`${BASE}/memberships/${id}/leaves`, body);
  }
  cancelLeave(id: number, leaveId: number): Observable<HdLeave> {
    return this.api.post<HdLeave>(`${BASE}/memberships/${id}/leaves/${leaveId}/cancel`);
  }
  audits(id: number, query: { page?: number; per_page?: number } = {}): Observable<PagedResult<HdAudit>> {
    return this.api.getPaged<HdAudit>(`${BASE}/memberships/${id}/audits`, query);
  }

  // ---- coordination
  requests(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdCoordinationRequest>> {
    return this.api.getPaged<HdCoordinationRequest>(`${BASE}/coordination/requests`, query);
  }
  request(id: number): Observable<HdCoordinationRequest> {
    return this.api.get<HdCoordinationRequest>(`${BASE}/coordination/requests/${id}`);
  }
  transfer(id: number, body: { membership_id: number; reason?: string | null }): Observable<HdCoordinationRequest> {
    return this.api.post<HdCoordinationRequest>(`${BASE}/coordination/requests/${id}/transfer`, body);
  }
  rejectRequest(id: number, reason: string): Observable<HdCoordinationRequest> {
    return this.api.post<HdCoordinationRequest>(`${BASE}/coordination/requests/${id}/reject`, { reason });
  }
}
