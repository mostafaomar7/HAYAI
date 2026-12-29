import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, shareReplay } from 'rxjs';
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

export type HdLookups = Partial<Record<HdLookupList, HdLookup[]>> & Record<string, HdLookup[] | undefined> & {
  /** P3 N: help text the server keeps for some fields (`break_glass_reason`). */
  field_hints?: Record<string, { en?: string; ar?: string }>;
};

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
  /** A string on the wire (`"100"`). */
  amount: number | string;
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
  /** 1C K: hidden from patients until an admin activates the doctor. */
  activated_at?: string | null;
  awaiting_activation?: boolean;
  awaiting_activation_label?: string | null;
}

export interface HdMembershipBody {
  max_daily_requests?: number | null;
  max_active_cases?: number | null;
  care_team_id?: number | null;
  role?: HdRole;
  display_title_en?: string | null;
  display_title_ar?: string | null;
  /** `amount` is a string on the wire (`"100"`). */
  prices?: { consultation_type: string; amount: number | string }[];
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

// ------------------------------------------------- phase 1B: the assistant

export const HD_ASSISTANT_OPTIONS = [
  'request_plan', 'contact_doctor', 'book_appointment', 'follow_previous', 'send_meal_photo',
  'request_plan_change', 'review_progress', 'prices', 'contact_support', 'other_question'
] as const;

export interface HdBilingual { key: string; label_en: string; label_ar: string; label?: string; }

export interface HdIntakeQuestion {
  key: string;
  label_en: string;
  label_ar: string;
  type: 'text' | 'number' | 'choice';
  options?: HdBilingual[];
}

export interface HdAssistantConfig {
  enabled: boolean;
  welcome_en: string | null;
  welcome_ar: string | null;
  options: string[];
  /** A map on write; the API answers `[]` when nothing is renamed. */
  option_labels: Record<string, { en?: string | null; ar?: string | null }> | [];
  intake_questions: HdIntakeQuestion[];
  working_hours_en: string | null;
  working_hours_ar: string | null;
  languages: ('ar' | 'en')[];
  intent_ai: boolean;
  medical_ai: { enabled: boolean; module: string | null };
  handover_keywords: { en: string[]; ar: string[] };
  /** Phase 2 keys: read, never sent from this screen. */
  ai_chat_modules?: unknown;
  doctor_prompts?: unknown;
}

export interface HdAssistant {
  care_specialty_id: number;
  config: HdAssistantConfig;
  defaults: HdAssistantConfig;
  options_catalog: HdBilingual[];
  medical_ai_modules: string[];
}

export const HD_POLICY_KEYS = [
  'doctor_reminder_1', 'doctor_reminder_2', 'expected_available_min', 'expected_available_max',
  'expected_busy', 'team_leader', 'coordinator'
] as const;
export type HdPolicyKey = typeof HD_POLICY_KEYS[number];
export type HdPolicyValues = Record<HdPolicyKey, number>;

export interface HdResponsePolicy {
  care_specialty_id: number;
  policy: HdPolicyValues;
  defaults: HdPolicyValues;
  customised: boolean;
}

// ------------------------------------------------ templates, rules, pathways

export const HD_TEMPLATE_KINDS = ['reminder', 'scheduled', 'automated_response', 'follow_up'] as const;
export const HD_SCHEDULE_KINDS = ['one_time', 'daily', 'weekly', 'monthly', 'appointment', 'plan_start', 'plan_end', 'event', 'survey', 'report'] as const;

export interface HdTemplateSchedule {
  kind?: string | null;
  time_of_day?: string | null;
  /** 1 = Monday … 7 = Sunday. */
  weekdays?: number[] | null;
  every_days?: number | null;
}

export interface HdTemplate {
  id: number;
  key: string;
  kind: string;
  care_specialty_id: number | null;
  title_en: string | null;
  title_ar: string | null;
  body_en: string;
  body_ar: string;
  options: HdBilingual[];
  schedule: HdTemplateSchedule | null;
  is_active: boolean;
  sort_order: number;
  updated_at?: string | null;
}
export type HdTemplateBody = Partial<Omit<HdTemplate, 'id' | 'updated_at'>>;

export const HD_RULE_ACTIONS = ['assistant_message', 'notify_doctor', 'doctor_task', 'escalate', 'stop_dependents', 'stop_scheduled'] as const;
/** The events that fire today; the rest wait for plans, meal logs and appointments. */
export const HD_LIVE_EVENTS = ['plan_modification_requested', 'lab_result_uploaded', 'sharing_revoked', 'doctor_no_reply'];
export const HD_TASK_TYPES = ['plan_modification', 'review_attachment', 'data_answered', 'lab_result', 'safety_alert', 'transfer_refused', 'supervisor_review', 'automation', 'new_shared_data', 'meal_photo_review'] as const;
export const HD_RULE_STATUSES = ['pending', 'accepted', 'plan_sent', 'active_follow_up'] as const;
/** Button actions the patient app knows: an unknown key makes the tap fail. */
export const HD_BUTTON_KEYS = ['difficulty_reason', 'complete_data', 'send_documents', 'talk_to_assistant', ...HD_ASSISTANT_OPTIONS];

export interface HdRuleButton { key: string; label_en: string; label_ar: string; label?: string; data?: string[] | null; }

export interface HdRule {
  id: number;
  key: string;
  event: string;
  event_label?: string | null;
  action: string;
  action_label?: string | null;
  care_specialty_id: number | null;
  delay_minutes: number;
  conditions: { statuses?: string[] | null; days?: number | null } | null;
  message_en: string | null;
  message_ar: string | null;
  options: { task_type?: string | null; buttons?: HdRuleButton[] | null } | null;
  is_active: boolean;
  sort_order: number;
  runs_count?: number;
  updated_at?: string | null;
}
export type HdRuleBody = Partial<Omit<HdRule, 'id' | 'event_label' | 'action_label' | 'runs_count' | 'updated_at'>>;

export interface HdRuleCatalog { events: { key: string; label: string }[]; actions: { key: string; label: string }[]; }

export interface HdRuleRun {
  id: number;
  care_request_id: number | null;
  subject_type: string | null;
  subject_id: number | null;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed' | string;
  result: unknown;
  due_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export type HdPathwayStatus = 'draft' | 'approved' | 'archived';

export interface HdPathway {
  id: number;
  key: string;
  care_specialty_id: number | null;
  name_en: string;
  name_ar: string;
  triggers: { en: string[]; ar: string[] };
  alert_en: string | null;
  alert_ar: string | null;
  severity: 'urgent' | 'emergency';
  source: string;
  source_ref: string | null;
  approval_status: HdPathwayStatus;
  approved_at: string | null;
  approved_by?: { id: number; name: string } | string | null;
  updated_at?: string | null;
}
export type HdPathwayBody = Partial<Omit<HdPathway, 'id' | 'approval_status' | 'approved_at' | 'approved_by' | 'updated_at'>>;

// ------------------------------------------------------- customer service

export interface HdSupportRow {
  /** The conversation id. */
  id: number;
  patient_name: string | null;
  specialty: { key: string; name_en: string; name_ar: string } | null;
  care_request: { id: number; status: string; has_doctor: boolean } | null;
  support_requested_at: string | null;
  support_agent: { id: number; name: string } | null;
  last_message_at: string | null;
}

/** The shared chat API's header. Only what this screen reads is typed. */
export interface HdConversation {
  id: number;
  mode?: string | null;
  title?: string | null;
  me?: { role?: string | null; can_write?: boolean | null } | null;
  [k: string]: unknown;
}

export interface HdChatAttachment {
  id: number;
  name?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  size?: number | null;
  url?: string | null;
}

export interface HdChatMessage {
  id: number;
  seq: number;
  sender_role: 'patient' | 'doctor' | 'assistant' | 'support' | 'system' | string;
  sender?: { id?: number; name?: string | null } | null;
  type: string;
  body: string | null;
  payload?: unknown;
  attachments?: HdChatAttachment[] | null;
  client_message_id?: string | null;
  /** ISO-8601 UTC: shown in the browser's time, unlike the admin endpoints. */
  created_at: string;
}

// ------------------------------------------------------ coordination (1B)

export interface HdEscalation {
  id: number;
  level: string;
  care_request_id: number;
  care_membership_id: number | null;
  request_status: string | null;
  /** The specialty key. */
  specialty: string | null;
  awaiting_reply_since: string | null;
  fired_at: string | null;
  resolved_at: string | null;
}

export interface HdSafetyEvent {
  id: number;
  /** P3: null for a severe side effect no doctor could receive (`source: "side_effect"`). */
  care_request_id: number | null;
  care_membership_id: number | null;
  specialty: string | { key: string; name_en?: string; name_ar?: string } | null;
  risk_level: 'emergency' | 'high' | 'urgent' | string;
  source: 'red_flag' | 'pathway' | 'side_effect' | string;
  status_label?: string;
  status: 'open' | 'acknowledged' | 'resolved' | string;
  team_alerted: boolean | number | null;
  created_at: string | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
}

// ------------------------------------------------------------ phase 3

/** P3 counts: one shape everywhere, every known value present (0 when none). */
export interface HdCountRow { total: number; [k: string]: string | number | null | undefined; }
export interface HdCountGroup { total: number; [dim: string]: number | HdCountRow[] | undefined; }

export type HdApproval = 'draft' | 'approved' | 'archived';

export const HD_REPORT_TYPES = ['general', 'lab_review', 'file_review', 'medication_review', 'postop_recovery', 'preoperative_assessment', 'post_icu_recovery', 'second_opinion'] as const;
export const HD_SECTION_TYPES = ['text', 'list', 'table', 'next_steps', 'specialties'] as const;

export interface HdReportSection {
  key: string;
  title?: string;
  title_en: string;
  title_ar: string;
  type: string;
  required: boolean;
  columns?: string[] | null;
}

export interface HdReportTemplate {
  id: number;
  key: string;
  version: number;
  report_type: string;
  report_type_label?: string;
  title?: string;
  title_en: string;
  title_ar: string;
  description?: string | null;
  description_en: string | null;
  description_ar: string | null;
  specialty: { id: number; key: string; name: string } | null;
  care_specialty_id: number | null;
  sections: HdReportSection[];
  approval_status: HdApproval;
  approval_status_label?: string;
  source: string | null;
  source_ref: string | null;
  created_by: number | null;
  updated_by: number | null;
  editor_user_ids?: number[];
  approved_by: number | null;
  approved_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type HdReportTemplateBody = Partial<{
  key: string; care_specialty_id: number | null; report_type: string;
  title_en: string; title_ar: string; description_en: string | null; description_ar: string | null;
  source: string | null; source_ref: string | null; sections: HdReportSection[];
}>;

export interface HdReportRow {
  id: number;
  care_request_id: number;
  patient_id: number;
  care_membership_id: number | null;
  type: string;
  type_label?: string;
  status: 'draft' | 'issued' | 'superseded' | string;
  status_label?: string;
  specialty: { id: number; key: string; name: string } | null;
  template_key: string | null;
  template_version: number | null;
  corrects_id: number | null;
  superseded_by_id: number | null;
  issued_at: string | null;
  superseded_at: string | null;
  created_at: string;
}

export interface HdFileReviewRow {
  id: number;
  care_request_id: number;
  patient_id: number;
  care_membership_id: number | null;
  care_specialty_id: number | null;
  status: 'draft' | 'completed' | string;
  status_label?: string;
  has_report: boolean;
  created_at: string;
  completed_at: string | null;
}

export type HdDrugKind = 'drug-ingredients' | 'drug-products' | 'drug-interactions';
export const HD_DRUG_SEVERITIES = ['minor', 'moderate', 'major', 'contraindicated'] as const;

export interface HdDrugRow {
  id: number;
  // ingredient
  key?: string;
  // ingredient / product
  name_en?: string | null;
  name_ar?: string | null;
  name?: string | null;
  // product
  aliases?: string[];
  form?: string | null;
  ingredients?: { key: string; name: string | null; strength: string | null }[];
  // interaction
  ingredient_a_key?: string;
  ingredient_b_key?: string;
  ingredient_a?: { key: string; name: string | null } | null;
  ingredient_b?: { key: string; name: string | null } | null;
  severity?: string;
  severity_label?: string;
  text_en?: string | null;
  text_ar?: string | null;
  text?: string | null;
  // shared
  source: string | null;
  source_ref: string | null;
  approval_status: HdApproval;
  approval_status_label?: string;
  editor_user_ids?: number[];
  created_by: number | null;
  approved_by: number | null;
  approved_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HdMedReviewSetting {
  specialty: { id: number; key: string; name: string; name_en?: string; name_ar?: string };
  can_authorise_medication_changes: boolean;
}

export interface HdLabAlert {
  id: number;
  care_request_id: number;
  care_membership_id: number | null;
  specialty: string | null;
  request_status: string | null;
  request_status_label?: string;
  status: 'open' | 'escalated' | 'acknowledged' | 'retracted' | 'corrected' | string;
  status_label?: string;
  care_safety_event_id: number | null;
  care_escalation_id: number | null;
  created_at: string;
  ack_due_at: string | null;
  acknowledged_at: string | null;
  escalated_at: string | null;
  retracted_at: string | null;
}

export interface HdReferral {
  id: number;
  status: string;
  status_label?: string;
  priority: 'routine' | 'soon' | 'urgent' | string;
  priority_label?: string;
  patient: { id: number; name: string } | null;
  from_specialty: { id: number; key: string; name: string } | null;
  to_specialty: { id: number; key: string; name: string } | null;
  referring_doctor_name: string | null;
  from_care_request_id: number | null;
  target_care_request_id: number | null;
  target_link: string | null;
  target_status: string | null;
  routed_to_suggested: boolean | null;
  requested_share_count: number;
  accepted_share_count: number;
  created_at: string;
  expires_at: string | null;
  answered_at: string | null;
  closed_at: string | null;
}

export interface HdHandover {
  id: number;
  care_request_id: number;
  specialty: { id: number; key: string; name: string } | null;
  from_doctor: { membership_id: number; name: string } | null;
  to_doctor: { membership_id: number; name: string } | null;
  trigger: string;
  trigger_label?: string;
  status: 'waiting' | 'open' | 'closed' | 'cancelled' | string;
  status_label?: string;
  handed_over_at: string | null;
  opened_at: string | null;
  closed_at: string | null;
  close_reason: string | null;
  close_reason_label: string | null;
  patient_id: number;
  actor_user_id: number | null;
  has_note: boolean;
  note_until: string | null;
  has_ai_draft: boolean;
  consent_status: string;
  consent_status_label?: string;
  consent_expires_at: string | null;
  consent_answered_at: string | null;
  grants_listed: number;
  grants_moved: number;
  grants_refused: number;
  grants_carried: number;
}

export interface HdLeadDoctor { membership_id: number; name: string; profile_image?: string | null }
export interface HdLeadPhysician {
  patient_id: number;
  lead: { id: number; care_request_id: number; specialty: { id: number; key: string; name: string } | null; doctor: HdLeadDoctor; set_by: string; set_by_label?: string; since: string } | null;
  team: { care_request_id: number; specialty: { id: number; key: string; name: string } | null; doctor: HdLeadDoctor; status: string; status_label?: string; since: string; role: 'lead' | 'member' | string; role_label?: string; is_lead: boolean }[];
}

export const HD_SNAPSHOT_TYPES = ['lab_review', 'file_review', 'medication_review', 'report', 'statement', 'prescription'] as const;
export type HdSnapshotType = typeof HD_SNAPSHOT_TYPES[number];

export interface HdSnapshot {
  type: HdSnapshotType;
  id: number;
  care_request_id: number | null;
  patient_id: number | null;
  care_membership_id: number | null;
  doctor_id: number | null;
  membership_status: string | null;
  membership_status_label?: string;
  file_path: string | null;
  record: Record<string, unknown> | null;
}

// ------------------------------------------------------------ phase 1C

export type HdQuery = Record<string, string | number | boolean | null | undefined>;
export interface HdNamed { id: number; key?: string; name?: string; name_en?: string; name_ar?: string; }

// ---- A: appointments (area hayai_doctors_coordination), metadata only
export const HD_APPT_STATUSES = ['held', 'proposed', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired'] as const;

export interface HdAppointmentAudit { action: string; actor_role: string | null; actor_user_id: number | null; at: string; starts_at: string | null; reason: string | null; }

export interface HdAppointment {
  id: number;
  status: string;
  status_label?: string | null;
  consultation_type: 'online' | 'clinic' | string;
  consultation_type_label?: string | null;
  starts_at: string;
  ends_at: string;
  duration_minutes: number | null;
  specialty: HdNamed | null;
  doctor: { membership_id: number; name: string; profile_image?: string | null; title?: string | null; specialty?: string | null } | null;
  patient: { id: number; first_name: string | null } | null;
  care_request_id: number | null;
  series_id: number | string | null;
  booked_by: string | null;
  cancelled_by: string | null;
  cancel_code: string | null;
  cancel_code_label?: string | null;
  no_show_party: string | null;
  rescheduled_count: number | null;
  created_at: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  audits?: HdAppointmentAudit[];
}

// ---- B: plan settings per specialty
export interface HdTrackingParameter { key: string; name_en: string; name_ar: string; unit?: string | null; }
export interface HdDefaultTask {
  key?: string | null;
  title: string;
  description?: string | null;
  frequency: 'daily' | 'weekly';
  weekdays?: number[] | null;
  time_of_day?: string | null;
  reminder?: boolean | null;
}
export interface HdPlanSettings {
  care_specialty_id: number;
  specialty_key: string;
  customised: boolean;
  plan_type: string;
  label_en: string | null;
  label_ar: string | null;
  default_label: { en: string; ar: string };
  tracking_parameters: HdTrackingParameter[];
  required_measurements: string[];
  default_tasks: HdDefaultTask[];
  review_frequency_days: number | null;
  package_permissions: string[];
  /** P2: the day types a new nutrition plan starts with; null = standard only. */
  day_variants?: string[] | null;
  choices: { plan_types: { key: string; label: string }[]; package_types: { key: string; label_en: string; label_ar: string; label?: string; /** P3 K: false = no package of this type can exist yet (phase 5). */ creatable?: boolean }[]; day_variants?: { key: string; label: string }[] };
}
export type HdPlanSettingsBody = Partial<Pick<HdPlanSettings, 'plan_type' | 'label_en' | 'label_ar' | 'tracking_parameters' | 'required_measurements' | 'default_tasks' | 'review_frequency_days' | 'package_permissions' | 'day_variants'>>;

// ================================================================ Phase 2

// ---- B: HAYAI food items (area hayai_doctors_content)
export const HD_FOOD_CATEGORIES = ['grains_bread', 'legumes', 'vegetables', 'fruits', 'meat_poultry', 'fish_seafood', 'eggs', 'dairy', 'fats_oils', 'nuts_seeds', 'sweets', 'beverages', 'mixed_dishes', 'street_food', 'restaurant_food', 'local_products', 'other'] as const;
export const HD_FOOD_PREPARATIONS = ['raw', 'cooked', 'boiled', 'steamed', 'grilled', 'roasted', 'baked', 'fried', 'stewed'] as const;
export const HD_FOOD_UNITS = ['gram', 'kilogram', 'milliliter', 'cup', 'tablespoon', 'teaspoon', 'piece', 'slice', 'serving'] as const;
/** Units whose weight a food can carry (`unit_grams`); milliliter is the density in g per ml. */
export const HD_FOOD_UNIT_GRAMS = ['milliliter', 'cup', 'tablespoon', 'teaspoon', 'piece', 'slice', 'serving'] as const;
/** The 14 nutrients per 100 g, with their unit and physical (typing) cap. */
export const HD_NUTRIENTS: { key: string; unit: 'kcal' | 'g' | 'ml' | 'mg'; max: number }[] = [
  { key: 'calories', unit: 'kcal', max: 1000 }, { key: 'protein', unit: 'g', max: 100 }, { key: 'carbohydrates', unit: 'g', max: 100 },
  { key: 'fat', unit: 'g', max: 100 }, { key: 'saturated_fat', unit: 'g', max: 100 }, { key: 'fiber', unit: 'g', max: 100 },
  { key: 'sugar', unit: 'g', max: 100 }, { key: 'water', unit: 'ml', max: 100 }, { key: 'sodium', unit: 'mg', max: 100000 },
  { key: 'potassium', unit: 'mg', max: 100000 }, { key: 'phosphorus', unit: 'mg', max: 100000 }, { key: 'calcium', unit: 'mg', max: 100000 },
  { key: 'iron', unit: 'mg', max: 100000 }, { key: 'magnesium', unit: 'mg', max: 100000 }
];
export interface HdFoodItem {
  id: number;
  name: string; name_en: string | null; name_ar: string | null;
  category: string; category_label?: string | null;
  preparation: string | null; preparation_label?: string | null;
  default_unit: string | null; default_unit_label?: string | null;
  unit_grams: Record<string, number> | null;
  portions?: { unit: string; unit_label?: string; grams: number }[];
  nutrients_per_100g: Record<string, number | null> | null;
  nutrients?: { key: string; label?: string; unit?: string; unit_label?: string; value: number | null }[];
  is_local: boolean;
  source: string | null; source_ref: string | null;
  approval_status: 'draft' | 'approved' | 'archived'; approval_status_label?: string;
  owner: 'hayai' | 'doctor'; owner_label?: string;
  approved_at: string | null; updated_at: string | null; created_at?: string | null; archived_at?: string | null;
  created_by_membership_id?: number | null;
  copied_from_id: number | null; revision_of_id: number | null; replaced_by_id: number | null;
  created_by: number | null; updated_by: number | null; approved_by: number | null;
  editor_user_ids: number[];
}
export interface HdFoodItemBody {
  name_en?: string | null; name_ar?: string | null; category?: string; preparation?: string | null; default_unit?: string | null;
  unit_grams?: Record<string, number> | null; nutrients_per_100g?: Record<string, number | null> | null;
  source?: string | null; source_ref?: string | null; is_local?: boolean;
}

// ---- D: tracking parameters (area hayai_doctors_content; a plain array, not paged)
export const HD_TRACKING_UNITS = ['kg', 'g', 'cm', 'm', 'mmhg', 'mg_dl', 'mmol_l', 'bpm', 'breaths_min', 'celsius', 'percent', 'ml', 'l', 'kcal', 'steps', 'hours', 'minutes', 'iu', 'units', 'times'] as const;
export interface HdTrackingDef {
  id: number; key: string; name: string; name_en: string; name_ar: string;
  unit: string; unit_label?: string; value_type: 'number' | 'integer';
  min_value: number | null; max_value: number | null;
  daily_aggregate: 'sum' | 'last' | 'average'; daily_aggregate_label?: string;
  is_active: boolean; is_system: boolean; sort_order: number; updated_at: string | null;
}
export interface HdTrackingDefBody {
  key?: string; unit?: string; name_en?: string; name_ar?: string; min_value?: number | null; max_value?: number | null;
  value_type?: string; daily_aggregate?: string; is_active?: boolean; sort_order?: number;
}

// ---- E: doctor-assistant prompts and AI-chat modules
export interface HdDoctorPrompt { key: string; text_en: string; text_ar: string; enabled: boolean; is_default?: boolean; customised?: boolean; }
export interface HdDoctorAssistant {
  care_specialty_id: number;
  switch_on: boolean;
  capability_on: boolean;
  prompts: HdDoctorPrompt[];
  default_keys: string[];
  custom_key_prefix: string;
  ai_chat_modules: { key: string; label: string }[];
  ai_chat_modules_saved: string[] | null;
  ai_modules_catalog: string[];
}

// ---- H: break-glass read of one doctor-AI answer (super admin only)
export interface HdDoctorAiNote {
  id: number; care_request_id: number; is_ai: boolean; label?: string; notice?: string | null; prompt_key?: string | null;
  question: string | null; answer: string | null; language?: string | null;
  sections?: { key: string; label?: string; source?: string; as_of?: string | null; cited?: boolean; cut?: boolean }[];
  missing_information?: string[];
  created_at: string | null;
  care_membership_id: number | null; doctor_user_id: number | null; patient_id: number | null;
  hidden_from_doctor: boolean; hidden_from_doctor_reason: 'access_withdrawn' | 'access_ended' | null;
}

// ---- C: HAYAI plan templates (area hayai_doctors_content)
export const HD_PLAN_CATEGORIES = ['diabetes', 'kidney', 'heart', 'obesity', 'pregnancy', 'children', 'sports', 'other'] as const;
export interface HdPlanMeasurement { key?: string | null; name: string; unit?: string | null; frequency: string; target?: string | null; }
export interface HdPlanFollowUp { after_days: number; type: string; note?: string | null; }
export interface HdPlanMessage { kind: string; body: string; time_of_day?: string | null; weekdays?: number[] | null; offset_minutes?: number | null; }
export interface HdPlanContent {
  goals?: string[];
  instructions?: string | null;
  tasks?: HdDefaultTask[];
  measurements?: HdPlanMeasurement[];
  follow_up?: HdPlanFollowUp[];
  scheduled_messages?: HdPlanMessage[];
  sections?: { title: string; body: string }[];
}
export interface HdPlanTemplate {
  id: number;
  scope: string;
  scope_label?: string | null;
  care_specialty_id: number | null;
  plan_type: string;
  title: string;
  category: string | null;
  category_label?: string | null;
  language: 'en' | 'ar' | null;
  description: string | null;
  duration_days: number | null;
  approval_status: 'draft' | 'approved' | 'archived' | string;
  source: string | null;
  source_ref: string | null;
  usage_count: number | null;
  content: HdPlanContent | null;
  approved_at: string | null;
  updated_at: string | null;
}
export type HdPlanTemplateBody = Partial<Pick<HdPlanTemplate, 'title' | 'source' | 'source_ref' | 'care_specialty_id' | 'category' | 'language' | 'description' | 'duration_days' | 'plan_type' | 'content'>>;

// ---- D: care plans (metadata only)
export const HD_PLAN_STATUSES = ['draft', 'sent', 'accepted', 'active', 'suspended', 'ended', 'declined', 'superseded'] as const;
export interface HdCarePlan {
  id: number;
  care_request_id: number;
  patient_id: number | null;
  care_specialty_id: number | null;
  specialty_key: string | null;
  care_membership_id: number | null;
  plan_type: string;
  status: string;
  status_label?: string | null;
  latest_version_no: number | null;
  end_reason: string | null;
  created_at: string | null;
  published_at: string | null;
  accepted_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  versions?: { version_no: number; status: string; care_membership_id: number | null; start_date: string | null; end_date: string | null; created_at: string | null; opened_at: string | null; responded_at: string | null }[];
  events?: { id: number; action: string; action_label?: string | null; actor_role: string | null; actor_name: string | null; version_id: number | null; reason: null; at: string }[];
}

// ---- E: form templates (area hayai_doctors_content)
export const HD_FORM_PURPOSES = ['assessment', 'follow_up_survey', 'check_in', 'preparation', 'other'] as const;
export interface HdFieldTypeInfo { key: string; label?: string; label_en: string; label_ar: string; is_file: boolean; extensions?: string[]; max_size_mb?: number; max_files?: number; }
export interface HdKeyLabel { key: string; label?: string; label_en: string; label_ar: string; }
export interface HdFieldTypes {
  types: HdFieldTypeInfo[];
  conditions: string[];
  datetime_modes: string[];
  units: HdKeyLabel[];
  body_regions: HdKeyLabel[];
  body_sides: string[];
  teeth: { notation: string; permanent: number[]; primary: number[] };
  limits: { fields: number; options: number; text_max_length: number };
}
/** A question: the common keys plus its type's own settings, kept as sent. */
export interface HdFormField {
  key: string;
  type: string;
  label_en?: string | null;
  label_ar?: string | null;
  help_en?: string | null;
  help_ar?: string | null;
  required?: boolean;
  show_if?: { field: string; op: string; value?: unknown } | null;
  [setting: string]: unknown;
}
export interface HdFormTemplate {
  id: number;
  key: string;
  version: number;
  scope: 'hayai' | 'specialty' | string;
  scope_label?: string | null;
  care_specialty_id: number | null;
  purpose: string;
  purpose_label?: string | null;
  title?: string | null;
  title_en: string | null;
  title_ar: string | null;
  description_en: string | null;
  description_ar: string | null;
  approval_status: 'draft' | 'approved' | 'archived' | string;
  approval_status_label?: string | null;
  is_mine?: boolean;
  questions_count: number | null;
  approved_at: string | null;
  updated_at: string | null;
  created_at?: string | null;
  source: string | null;
  source_ref: string | null;
  fields?: HdFormField[];
}
export type HdFormTemplateBody = Partial<Pick<HdFormTemplate, 'key' | 'scope' | 'care_specialty_id' | 'title_en' | 'title_ar' | 'purpose' | 'description_en' | 'description_ar' | 'source' | 'source_ref' | 'fields'>>;

// ---- F: ratings
export const HD_RATING_KINDS = ['doctor', 'service', 'conversation'] as const;
export const HD_RATING_OCCASIONS = ['request_closed', 'follow_up', 'appointment', 'video_session', 'discharge_day_30'] as const;
export interface HdRatingReason { key: string; label_en: string; label_ar: string; tone: 'positive' | 'negative' | null; label?: string; }
export interface HdRatingConfigValues {
  enabled: boolean;
  after_follow_up: boolean;
  follow_up_kinds: string[];
  on_close: boolean;
  close_kinds: string[];
  valid_days: number;
  reasons: Record<string, HdRatingReason[]>;
}
export interface HdRatingConfig {
  care_specialty_id: number;
  config: HdRatingConfigValues;
  defaults: HdRatingConfigValues;
  customised: boolean;
  kinds: { key: string; label: string }[];
  tones: string[];
}
export interface HdRating {
  id: number;
  kind: string;
  kind_label?: string | null;
  occasion: string;
  occasion_label?: string | null;
  stars: number;
  reasons: { key: string; label: string }[];
  comment: string | null;
  specialty: HdNamed | null;
  care_request_id: number | null;
  occasion_reference: unknown;
  patient: { id: number; name: string } | null;
  doctor: { membership_id: number; name: string } | null;
  share_with_doctor: boolean;
  created_at: string;
}
export interface HdAvg { average: number | null; count: number; }
export interface HdRatingSummary { averages: Record<string, HdAvg>; distribution: Record<string, Record<string, number>>; }

// ---- G: medical-update fields
export interface HdMedicalField { key: string; label_en: string; label_ar: string; required?: boolean; max_length?: number | null; label?: string; }
export interface HdMedicalUpdates {
  care_specialty_id: number;
  fields: HdMedicalField[];
  defaults: HdMedicalField[];
  customised: boolean;
  limits: { title_max: number; field_max: number; max_fields: number };
}

// ---- H: packages
export const HD_PACKAGE_TYPES = ['free_initial', 'single_consultation', 'weekly_follow_up', 'monthly_follow_up', 'quarterly_follow_up', 'annual_follow_up', 'family', 'hospital_sponsored', 'insurance_sponsored', 'corporate'] as const;
/** P5 L: a sponsor pays; each needs a `care_sponsor_id` of the matching kind. */
export const HD_SPONSORED_TYPES = ['hospital_sponsored', 'insurance_sponsored', 'corporate'] as const;
export interface HdSponsorBrief { id: number; kind: string; kind_label?: string; name: string; status?: string; }
export interface HdPackage {
  id: number;
  care_specialty_id: number;
  specialty: HdNamed | null;
  type: string;
  type_label?: string | null;
  status: string;
  status_label?: string | null;
  name_en: string | null;
  name_ar: string | null;
  description_en: string | null;
  description_ar: string | null;
  consultations: number | null;
  plan_reviews: number | null;
  messages: number | null;
  duration_days: number | null;
  response_minutes: number | null;
  consultation_types: string[];
  price: number;
  currency: string;
  doctor_share_percent: number | null;
  resolved_share_percent: number | null;
  max_members: number | null;
  repeat_after_days: number | null;
  is_active: boolean;
  sort_order: number;
  is_sponsored?: boolean;
  care_sponsor_id?: number | null;
  sponsor?: HdSponsorBrief | null;
  care_membership_id: number | null;
  care_request_id: number | null;
  proposal_note: string | null;
  decision_note: string | null;
  decided_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}
export type HdPackageBody = Partial<Pick<HdPackage, 'type' | 'name_en' | 'name_ar' | 'description_en' | 'description_ar' | 'consultations' | 'plan_reviews' | 'messages' | 'duration_days' | 'response_minutes' | 'consultation_types' | 'price' | 'doctor_share_percent' | 'max_members' | 'repeat_after_days' | 'is_active' | 'sort_order' | 'care_sponsor_id'>>;

// ---- I: subscriptions
export interface HdUsage { limit: number | null; used: number; remaining: number | null; }
export interface HdSubscription {
  id: number;
  status: string;
  status_label?: string | null;
  payment_status: string;
  payment_status_label?: string | null;
  care_request_id: number | null;
  specialty: HdNamed | null;
  package: { id: number; type: string; type_label?: string | null; name: string; duration_days: number | null; response_minutes: number | null; consultation_types: string[]; consultation_types_label?: string | null; max_members: number | null; description: string | null } | null;
  price: number;
  currency: string;
  usage: Record<string, HdUsage> | null;
  consented_at: string | null;
  terms_version: string | null;
  starts_at: string | null;
  ends_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  expired_at: string | null;
  created_at: string | null;
  patient: { id: number; user_id: number | null; name: string } | null;
  doctor_share_percent: number | null;
  payment_gateway: string | null;
  payment_reference: string | null;
  paid_amount: number | null;
  paid_reference: string | null;
  paid_note: string | null;
  paid_at: string | null;
  waive_reason: string | null;
  waived_at: string | null;
  cancelled_by: string | null;
  consent_ip?: string | null;
  members_count: number | null;
  payer?: 'sponsor' | 'patient' | string | null;
  sponsor?: HdSponsorBrief | null;
  care_sponsor_voucher_id?: number | null;
  care_sponsor_settlement_id?: number | null;
  members?: { id: number; patient_id: number | null; name: string; status: string; status_label?: string | null; expires_at: string | null; responded_at: string | null }[];
}

// ---- J: earnings, payouts, finance
export interface HdEarning {
  id: number;
  kind: 'earning' | 'reversal' | string;
  kind_label?: string | null;
  status: 'pending' | 'approved' | 'paid' | string;
  status_label?: string | null;
  package_type: string | null;
  package_type_label?: string | null;
  gross: number;
  share_percent: number | null;
  doctor_amount: number;
  platform_amount: number;
  currency: string;
  care_payout_id: number | null;
  created_at: string | null;
  approved_at: string | null;
  care_subscription_id: number | null;
  care_request_id: number | null;
  care_specialty_id: number | null;
  care_membership_id: number | null;
  reverses_id: number | null;
  doctor: { id: number; name: string } | null;
  note: string | null;
  payer?: 'sponsor' | 'patient' | string | null;
  care_sponsor_id?: number | null;
}
export interface HdApproveResult { approved: number[]; skipped: { id: number; reason: string }[]; }
export interface HdPayout {
  id: number;
  care_membership_id: number;
  total: number;
  currency: string;
  earnings_count: number;
  status: 'pending' | 'paid' | string;
  status_label?: string | null;
  reference: string | null;
  paid_at: string | null;
  created_at: string | null;
  care_specialty_id: number | null;
  doctor: { id: number; name: string } | null;
  note: string | null;
  earnings?: HdEarning[];
}
export interface HdMoneyBlock { count: number; gross: number; doctor_amount: number; platform_amount: number; }
export interface HdFinanceSummary {
  currency: string;
  subscriptions: { by_status: Record<string, number>; by_payment_status: Record<string, number> };
  collected: number;
  refunded: number;
  net: number;
  earnings: Record<'pending' | 'approved' | 'paid', HdMoneyBlock>;
  payouts: { pending: number; paid: number };
}

// ---- L: analytics
export interface HdAnalyticsMeta { from: string; to: string; care_specialty_id: number | null; data_as_of: string; }
export interface HdDoctorMetrics {
  requests_received: number;
  requests_accepted: number;
  average_first_human_reply_minutes: number | null;
  first_human_reply_measured: number;
  average_plan_preparation_minutes: number | null;
  plan_preparation_measured: number;
  active_patients: number;
  plans_published: number;
  overdue_requests: number;
  completed_follow_ups: number;
  satisfaction: Record<string, HdAvg> | null;
  continuation_rate_percent: number | null;
}
export interface HdDoctorAnalyticsRow {
  membership_id: number;
  doctor: { id?: number; name: string } | null;
  specialty: HdNamed | string | null;
  status: string;
  awaiting_activation: boolean;
  metrics: HdDoctorMetrics;
}
/** Chatbot and platform answers: `metrics` carries `definitions` and `waiting` beside the numbers. */
export interface HdAnalyticsBlock extends HdAnalyticsMeta {
  metrics: Record<string, unknown> & { definitions?: Record<string, string>; waiting?: Record<string, string> };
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

  // ---- 1B: assistant and reply timeline (per specialty)
  assistant(specialtyId: number): Observable<HdAssistant> {
    return this.api.get<HdAssistant>(`${BASE}/specialties/${specialtyId}/assistant`);
  }
  updateAssistant(specialtyId: number, body: Partial<HdAssistantConfig>): Observable<HdAssistant> {
    return this.api.patch<HdAssistant>(`${BASE}/specialties/${specialtyId}/assistant`, body);
  }
  responsePolicy(specialtyId: number): Observable<HdResponsePolicy> {
    return this.api.get<HdResponsePolicy>(`${BASE}/specialties/${specialtyId}/response-policy`);
  }
  updateResponsePolicy(specialtyId: number, body: Partial<HdPolicyValues>): Observable<HdResponsePolicy> {
    return this.api.patch<HdResponsePolicy>(`${BASE}/specialties/${specialtyId}/response-policy`, body);
  }
  resetResponsePolicy(specialtyId: number): Observable<HdResponsePolicy> {
    return this.api.post<HdResponsePolicy>(`${BASE}/specialties/${specialtyId}/response-policy/reset`);
  }

  // ---- 1B: message templates
  templates(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdTemplate>> {
    return this.api.getPaged<HdTemplate>(`${BASE}/message-templates`, query);
  }
  createTemplate(body: HdTemplateBody): Observable<HdTemplate> { return this.api.post<HdTemplate>(`${BASE}/message-templates`, body); }
  updateTemplate(id: number, body: HdTemplateBody): Observable<HdTemplate> { return this.api.patch<HdTemplate>(`${BASE}/message-templates/${id}`, body); }
  deleteTemplate(id: number): Observable<unknown> { return this.api.delete(`${BASE}/message-templates/${id}`); }

  // ---- 1B: follow-up rules
  rules(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdRule>> {
    return this.api.getPaged<HdRule>(`${BASE}/automation-rules`, query);
  }
  private catalog$: Observable<HdRuleCatalog> | null = null;
  ruleCatalog(): Observable<HdRuleCatalog> {
    if (!this.catalog$) this.catalog$ = this.api.get<HdRuleCatalog>(`${BASE}/automation-rules/catalog`).pipe(shareReplay(1));
    return this.catalog$;
  }
  resetRuleCatalog(): void { this.catalog$ = null; }
  createRule(body: HdRuleBody): Observable<HdRule> { return this.api.post<HdRule>(`${BASE}/automation-rules`, body); }
  updateRule(id: number, body: HdRuleBody): Observable<HdRule> { return this.api.patch<HdRule>(`${BASE}/automation-rules/${id}`, body); }
  deleteRule(id: number): Observable<unknown> { return this.api.delete(`${BASE}/automation-rules/${id}`); }
  ruleRuns(id: number, query: { status?: string | null; page?: number; per_page?: number }): Observable<PagedResult<HdRuleRun>> {
    return this.api.getPaged<HdRuleRun>(`${BASE}/automation-rules/${id}/runs`, query);
  }

  // ---- 1B: urgent-case pathways (area hayai_doctors_content)
  pathways(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdPathway>> {
    return this.api.getPaged<HdPathway>(`${BASE}/content/safety-pathways`, query);
  }
  createPathway(body: HdPathwayBody): Observable<HdPathway> { return this.api.post<HdPathway>(`${BASE}/content/safety-pathways`, body); }
  updatePathway(id: number, body: HdPathwayBody): Observable<HdPathway> { return this.api.patch<HdPathway>(`${BASE}/content/safety-pathways/${id}`, body); }
  approvePathway(id: number): Observable<HdPathway> { return this.api.post<HdPathway>(`${BASE}/content/safety-pathways/${id}/approve`); }
  archivePathway(id: number): Observable<HdPathway> { return this.api.post<HdPathway>(`${BASE}/content/safety-pathways/${id}/archive`); }

  // ---- 1B: customer service (area hayai_doctors_support)
  supportInbox(query: { state: string; page?: number; per_page?: number }): Observable<PagedResult<HdSupportRow>> {
    return this.api.getPaged<HdSupportRow>(`${BASE}/support/conversations`, query);
  }
  supportRow(id: number): Observable<HdSupportRow> { return this.api.get<HdSupportRow>(`${BASE}/support/conversations/${id}`); }
  claimSupport(id: number): Observable<HdSupportRow> { return this.api.post<HdSupportRow>(`${BASE}/support/conversations/${id}/claim`); }
  resolveSupport(id: number, note: string | null): Observable<{ id: number; mode: string }> {
    return this.api.post<{ id: number; mode: string }>(`${BASE}/support/conversations/${id}/resolve`, note ? { note } : {});
  }
  /** The shared chat API, not `admin/…`: the agent sees messages from the hand-over only. */
  conversation(id: number): Observable<HdConversation> { return this.api.get<HdConversation>(`/conversations/${id}`); }
  messages(id: number, query: { after_seq?: number; before_seq?: number; limit?: number }): Observable<HdChatMessage[]> {
    return this.api.get<unknown>(`/conversations/${id}/messages`, query).pipe(map(listOf<HdChatMessage>));
  }
  sendText(id: number, body: string, clientId: string): Observable<HdChatMessage> {
    return this.api.post<HdChatMessage>(`/conversations/${id}/messages`, { client_message_id: clientId, type: 'text', body });
  }
  sendFiles(id: number, files: File[], type: string, body: string | null, clientId: string): Observable<HdChatMessage> {
    const form = new FormData();
    form.append('client_message_id', clientId);
    form.append('type', type);
    if (body) form.append('body', body);
    for (const f of files) form.append('files[]', f);
    return this.api.postMultipart<HdChatMessage>(`/conversations/${id}/messages`, form);
  }
  attachmentUrl(conversationId: number, attachmentId: number): string {
    return `${this.api.baseUrl}/conversations/${conversationId}/attachments/${attachmentId}`;
  }

  // ---- 1B: coordination additions
  escalations(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdEscalation>> {
    return this.api.getPaged<HdEscalation>(`${BASE}/coordination/escalations`, query);
  }
  resolveEscalation(id: number): Observable<{ id: number; resolved_at: string }> {
    return this.api.post<{ id: number; resolved_at: string }>(`${BASE}/coordination/escalations/${id}/resolve`);
  }
  safetyEvents(query: Record<string, string | number | null | undefined>): Observable<PagedResult<HdSafetyEvent>> {
    return this.api.getPaged<HdSafetyEvent>(`${BASE}/coordination/safety-events`, query);
  }

  // ---- 1C A: appointments (area hayai_doctors_coordination)
  appointments(query: HdQuery): Observable<PagedResult<HdAppointment>> {
    return this.api.getPaged<HdAppointment>(`${BASE}/coordination/appointments`, clean(query));
  }
  appointment(id: number): Observable<HdAppointment> { return this.api.get<HdAppointment>(`${BASE}/coordination/appointments/${id}`); }
  cancelAppointment(id: number, reason: string): Observable<HdAppointment> {
    return this.api.post<HdAppointment>(`${BASE}/coordination/appointments/${id}/cancel`, { reason });
  }
  rescheduleAppointment(id: number, startsAt: string, reason: string): Observable<HdAppointment> {
    return this.api.post<HdAppointment>(`${BASE}/coordination/appointments/${id}/reschedule`, { starts_at: startsAt, reason });
  }

  // ---- 1C B: plan settings (no PATCH on this path)
  planSettings(specialtyId: number): Observable<HdPlanSettings> { return this.api.get<HdPlanSettings>(`${BASE}/specialties/${specialtyId}/plan-settings`); }
  updatePlanSettings(specialtyId: number, body: HdPlanSettingsBody): Observable<HdPlanSettings> {
    return this.api.put<HdPlanSettings>(`${BASE}/specialties/${specialtyId}/plan-settings`, body);
  }

  // ---- 1C C: plan templates (area hayai_doctors_content)
  planTemplates(query: HdQuery): Observable<PagedResult<HdPlanTemplate>> {
    return this.api.getPaged<HdPlanTemplate>(`${BASE}/content/plan-templates`, clean(query));
  }
  planTemplate(id: number): Observable<HdPlanTemplate> { return this.api.get<HdPlanTemplate>(`${BASE}/content/plan-templates/${id}`); }
  createPlanTemplate(body: HdPlanTemplateBody): Observable<HdPlanTemplate> { return this.api.post<HdPlanTemplate>(`${BASE}/content/plan-templates`, body); }
  updatePlanTemplate(id: number, body: HdPlanTemplateBody): Observable<HdPlanTemplate> { return this.api.patch<HdPlanTemplate>(`${BASE}/content/plan-templates/${id}`, body); }
  approvePlanTemplate(id: number): Observable<HdPlanTemplate> { return this.api.post<HdPlanTemplate>(`${BASE}/content/plan-templates/${id}/approve`); }
  archivePlanTemplate(id: number): Observable<HdPlanTemplate> { return this.api.post<HdPlanTemplate>(`${BASE}/content/plan-templates/${id}/archive`); }

  // ---- 1C D: care plans (metadata only)
  plans(query: HdQuery): Observable<PagedResult<HdCarePlan>> { return this.api.getPaged<HdCarePlan>(`${BASE}/plans`, clean(query)); }
  plan(id: number): Observable<HdCarePlan> { return this.api.get<HdCarePlan>(`${BASE}/plans/${id}`); }

  // ---- 1C E: form templates (area hayai_doctors_content)
  private fieldTypes$: Observable<HdFieldTypes> | null = null;
  fieldTypes(): Observable<HdFieldTypes> {
    if (!this.fieldTypes$) this.fieldTypes$ = this.api.get<HdFieldTypes>(`${BASE}/content/form-field-types`).pipe(shareReplay(1));
    return this.fieldTypes$;
  }
  resetFieldTypes(): void { this.fieldTypes$ = null; }
  formTemplates(query: HdQuery): Observable<PagedResult<HdFormTemplate>> {
    return this.api.getPaged<HdFormTemplate>(`${BASE}/content/form-templates`, clean(query));
  }
  formTemplate(id: number): Observable<HdFormTemplate> { return this.api.get<HdFormTemplate>(`${BASE}/content/form-templates/${id}`); }
  formVersions(id: number): Observable<HdFormTemplate[]> {
    return this.api.get<unknown>(`${BASE}/content/form-templates/${id}/versions`).pipe(map(listOf<HdFormTemplate>));
  }
  createFormTemplate(body: HdFormTemplateBody): Observable<HdFormTemplate> { return this.api.post<HdFormTemplate>(`${BASE}/content/form-templates`, body); }
  /**
   * A draft changes in place (200); an approved version answers 201 with a
   * new draft version, so the caller needs the status to know which happened.
   */
  updateFormTemplate(id: number, body: HdFormTemplateBody): Observable<{ status: number; data: HdFormTemplate; message: string }> {
    return this.http.patch<{ data: HdFormTemplate; message?: string }>(`${this.api.baseUrl}${BASE}/content/form-templates/${id}`, body, { observe: 'response' })
      .pipe(map(r => ({ status: r.status, data: r.body?.data as HdFormTemplate, message: r.body?.message ?? '' })));
  }
  approveFormTemplate(id: number): Observable<HdFormTemplate> { return this.api.post<HdFormTemplate>(`${BASE}/content/form-templates/${id}/approve`); }
  archiveFormTemplate(id: number): Observable<HdFormTemplate> { return this.api.post<HdFormTemplate>(`${BASE}/content/form-templates/${id}/archive`); }

  // ---- 1C F: ratings
  ratingConfig(specialtyId: number): Observable<HdRatingConfig> { return this.api.get<HdRatingConfig>(`${BASE}/specialties/${specialtyId}/ratings`); }
  updateRatingConfig(specialtyId: number, body: Partial<HdRatingConfigValues>): Observable<HdRatingConfig> {
    return this.api.patch<HdRatingConfig>(`${BASE}/specialties/${specialtyId}/ratings`, body);
  }
  resetRatingConfig(specialtyId: number): Observable<HdRatingConfig> { return this.api.post<HdRatingConfig>(`${BASE}/specialties/${specialtyId}/ratings/reset`); }
  ratings(query: HdQuery): Observable<PagedResult<HdRating>> { return this.api.getPaged<HdRating>(`${BASE}/ratings`, clean(query)); }
  ratingSummary(query: HdQuery): Observable<HdRatingSummary> { return this.api.get<HdRatingSummary>(`${BASE}/ratings/summary`, clean(query)); }

  // ---- 1C G: medical-update fields
  medicalUpdates(specialtyId: number): Observable<HdMedicalUpdates> { return this.api.get<HdMedicalUpdates>(`${BASE}/specialties/${specialtyId}/medical-updates`); }
  /** `null` goes back to the defaults. */
  updateMedicalUpdates(specialtyId: number, fields: HdMedicalField[] | null): Observable<HdMedicalUpdates> {
    return this.api.put<HdMedicalUpdates>(`${BASE}/specialties/${specialtyId}/medical-updates`, { fields });
  }

  // ---- 1C H: packages
  packages(query: HdQuery): Observable<PagedResult<HdPackage>> { return this.api.getPaged<HdPackage>(`${BASE}/packages`, clean(query)); }
  package(id: number): Observable<HdPackage> { return this.api.get<HdPackage>(`${BASE}/packages/${id}`); }
  createPackage(specialtyId: number, body: HdPackageBody): Observable<HdPackage> { return this.api.post<HdPackage>(`${BASE}/specialties/${specialtyId}/packages`, body); }
  updatePackage(id: number, body: HdPackageBody): Observable<HdPackage> { return this.api.patch<HdPackage>(`${BASE}/packages/${id}`, body); }
  setPackageOnSale(id: number, on: boolean): Observable<HdPackage> { return this.api.post<HdPackage>(`${BASE}/packages/${id}/${on ? 'activate' : 'deactivate'}`); }
  deletePackage(id: number): Observable<unknown> { return this.api.delete(`${BASE}/packages/${id}`); }
  approvePackage(id: number, body: { doctor_share_percent?: number | null; note?: string | null }): Observable<HdPackage> {
    return this.api.post<HdPackage>(`${BASE}/packages/${id}/approve`, body);
  }
  rejectPackage(id: number, reason: string): Observable<HdPackage> { return this.api.post<HdPackage>(`${BASE}/packages/${id}/reject`, { reason }); }

  // ---- 1C I: subscriptions
  subscriptions(query: HdQuery): Observable<PagedResult<HdSubscription>> { return this.api.getPaged<HdSubscription>(`${BASE}/subscriptions`, clean(query)); }
  subscription(id: number): Observable<HdSubscription> { return this.api.get<HdSubscription>(`${BASE}/subscriptions/${id}`); }
  markSubscriptionPaid(id: number, body: { reference: string; amount?: number | null; note?: string | null }): Observable<HdSubscription> {
    return this.api.post<HdSubscription>(`${BASE}/subscriptions/${id}/mark-paid`, body);
  }
  waiveSubscription(id: number, reason: string): Observable<HdSubscription> { return this.api.post<HdSubscription>(`${BASE}/subscriptions/${id}/waive`, { reason }); }
  cancelSubscription(id: number, reason: string): Observable<HdSubscription> { return this.api.post<HdSubscription>(`${BASE}/subscriptions/${id}/cancel`, { reason }); }

  // ---- 1C J: earnings, payouts, finance
  earnings(query: HdQuery): Observable<PagedResult<HdEarning>> { return this.api.getPaged<HdEarning>(`${BASE}/earnings`, clean(query)); }
  approveEarnings(ids: number[]): Observable<HdApproveResult> { return this.api.post<HdApproveResult>(`${BASE}/earnings/approve`, { ids }); }
  payouts(query: HdQuery): Observable<PagedResult<HdPayout>> { return this.api.getPaged<HdPayout>(`${BASE}/payouts`, clean(query)); }
  payout(id: number): Observable<HdPayout> { return this.api.get<HdPayout>(`${BASE}/payouts/${id}`); }
  createPayout(body: { care_membership_id: number; earning_ids: number[]; note?: string | null }): Observable<HdPayout> {
    return this.api.post<HdPayout>(`${BASE}/payouts`, body);
  }
  markPayoutPaid(id: number, body: { reference: string; paid_at?: string | null }): Observable<HdPayout> {
    return this.api.post<HdPayout>(`${BASE}/payouts/${id}/mark-paid`, body);
  }
  financeSummary(query: HdQuery): Observable<HdFinanceSummary> { return this.api.get<HdFinanceSummary>(`${BASE}/finance/summary`, clean(query)); }

  // ---- 1C K: activation
  activateMembership(id: number, reason: string | null): Observable<HdMembership> {
    return this.api.post<HdMembership>(`${BASE}/memberships/${id}/activate`, reason ? { reason } : {});
  }
  deactivateMembership(id: number, reason: string | null): Observable<HdMembership> {
    return this.api.post<HdMembership>(`${BASE}/memberships/${id}/deactivate`, reason ? { reason } : {});
  }

  // ---- 1C L: analytics
  analyticsDoctors(query: HdQuery): Observable<PagedResult<HdDoctorAnalyticsRow>> {
    return this.api.getPaged<HdDoctorAnalyticsRow>(`${BASE}/analytics/doctors`, clean(query));
  }
  analyticsChatbot(query: HdQuery): Observable<HdAnalyticsBlock> { return this.api.get<HdAnalyticsBlock>(`${BASE}/analytics/chatbot`, clean(query)); }
  analyticsPlatform(query: HdQuery): Observable<HdAnalyticsBlock> { return this.api.get<HdAnalyticsBlock>(`${BASE}/analytics/platform`, clean(query)); }

  // ---- P2 B: food items
  foodItems(query: HdQuery): Observable<PagedResult<HdFoodItem>> { return this.api.getPaged<HdFoodItem>(`${BASE}/content/food-items`, clean(query)); }
  foodItem(id: number): Observable<HdFoodItem> { return this.api.get<HdFoodItem>(`${BASE}/content/food-items/${id}`); }
  createFoodItem(body: HdFoodItemBody): Observable<HdFoodItem> { return this.api.post<HdFoodItem>(`${BASE}/content/food-items`, body); }
  /** An approved item answers with its draft revision: a new id. */
  updateFoodItem(id: number, body: HdFoodItemBody): Observable<HdFoodItem> { return this.api.patch<HdFoodItem>(`${BASE}/content/food-items/${id}`, body); }
  approveFoodItem(id: number): Observable<HdFoodItem> { return this.api.post<HdFoodItem>(`${BASE}/content/food-items/${id}/approve`); }
  archiveFoodItem(id: number): Observable<HdFoodItem> { return this.api.post<HdFoodItem>(`${BASE}/content/food-items/${id}/archive`); }
  copyFoodItem(id: number): Observable<HdFoodItem> { return this.api.post<HdFoodItem>(`${BASE}/content/food-items/${id}/copy`); }

  // ---- P2 D: tracking parameters
  trackingDefs(query: HdQuery): Observable<HdTrackingDef[]> {
    return this.api.get<unknown>(`${BASE}/content/tracking-parameters`, clean(query)).pipe(map(v => listOf<HdTrackingDef>(v)));
  }
  createTrackingDef(body: HdTrackingDefBody): Observable<HdTrackingDef> { return this.api.post<HdTrackingDef>(`${BASE}/content/tracking-parameters`, body); }
  updateTrackingDef(id: number, body: HdTrackingDefBody): Observable<HdTrackingDef> { return this.api.patch<HdTrackingDef>(`${BASE}/content/tracking-parameters/${id}`, body); }
  activateTrackingDef(id: number): Observable<HdTrackingDef> { return this.api.post<HdTrackingDef>(`${BASE}/content/tracking-parameters/${id}/activate`); }
  deactivateTrackingDef(id: number): Observable<HdTrackingDef> { return this.api.post<HdTrackingDef>(`${BASE}/content/tracking-parameters/${id}/deactivate`); }

  // ---- P2 E: doctor assistant
  doctorAssistant(specialtyId: number): Observable<HdDoctorAssistant> { return this.api.get<HdDoctorAssistant>(`${BASE}/specialties/${specialtyId}/doctor-assistant`); }
  /** The whole ordered list; `enabled` is always sent (left out means on). */
  saveDoctorPrompts(specialtyId: number, prompts: { key: string; text_en?: string; text_ar?: string; enabled: boolean }[]): Observable<HdDoctorAssistant> {
    return this.api.put<HdDoctorAssistant>(`${BASE}/specialties/${specialtyId}/doctor-assistant/prompts`, { prompts });
  }
  resetDoctorPrompts(specialtyId: number): Observable<HdDoctorAssistant> { return this.api.post<HdDoctorAssistant>(`${BASE}/specialties/${specialtyId}/doctor-assistant/prompts/reset`); }
  /** null = the specialty default, [] = none. */
  saveAiChatModules(specialtyId: number, modules: string[] | null): Observable<HdAssistant> {
    return this.api.put<HdAssistant>(`${BASE}/specialties/${specialtyId}/assistant`, { ai_chat_modules: modules });
  }

  // ---- P2 H: break-glass (a POST on purpose: the reason never goes in a URL)
  breakGlass(noteId: number, reason: string): Observable<HdDoctorAiNote> {
    return this.api.post<HdDoctorAiNote>(`${BASE}/doctor-ai-notes/${noteId}/break-glass`, { reason });
  }

  // ---- P3 B: report templates (a draft edits in place; an approved one answers 201 with a new version)
  reportTemplates(query: HdQuery): Observable<PagedResult<HdReportTemplate>> { return this.api.getPaged<HdReportTemplate>(`${BASE}/content/report-templates`, clean(query)); }
  reportTemplate(id: number): Observable<HdReportTemplate> { return this.api.get<HdReportTemplate>(`${BASE}/content/report-templates/${id}`); }
  reportTemplateVersions(id: number): Observable<HdReportTemplate[]> {
    return this.api.get<unknown>(`${BASE}/content/report-templates/${id}/versions`).pipe(map(listOf<HdReportTemplate>));
  }
  createReportTemplate(body: HdReportTemplateBody): Observable<HdReportTemplate> { return this.api.post<HdReportTemplate>(`${BASE}/content/report-templates`, body); }
  updateReportTemplate(id: number, body: HdReportTemplateBody): Observable<{ status: number; data: HdReportTemplate; message: string }> {
    return this.http.patch<{ data: HdReportTemplate; message?: string }>(`${this.api.baseUrl}${BASE}/content/report-templates/${id}`, body, { observe: 'response' })
      .pipe(map(r => ({ status: r.status, data: r.body?.data as HdReportTemplate, message: r.body?.message ?? '' })));
  }
  approveReportTemplate(id: number): Observable<HdReportTemplate> { return this.api.post<HdReportTemplate>(`${BASE}/content/report-templates/${id}/approve`); }
  archiveReportTemplate(id: number): Observable<HdReportTemplate> { return this.api.post<HdReportTemplate>(`${BASE}/content/report-templates/${id}/archive`); }

  // ---- P3 C, G: report and file-review metadata (never their content)
  reports(query: HdQuery): Observable<PagedResult<HdReportRow>> { return this.api.getPaged<HdReportRow>(`${BASE}/reports`, clean(query)); }
  reportCounts(query: HdQuery): Observable<HdCountGroup> { return this.api.get<HdCountGroup>(`${BASE}/reports/counts`, clean(query)); }
  fileReviews(query: HdQuery): Observable<PagedResult<HdFileReviewRow>> { return this.api.getPaged<HdFileReviewRow>(`${BASE}/file-reviews`, clean(query)); }
  fileReviewCounts(query: HdQuery): Observable<HdCountGroup & { with_report?: number }> { return this.api.get<HdCountGroup & { with_report?: number }>(`${BASE}/file-reviews/counts`, clean(query)); }

  // ---- P3 D: drug catalogue
  drugs(kind: HdDrugKind, query: HdQuery): Observable<PagedResult<HdDrugRow>> { return this.api.getPaged<HdDrugRow>(`${BASE}/content/${kind}`, clean(query)); }
  drug(kind: HdDrugKind, id: number): Observable<HdDrugRow> { return this.api.get<HdDrugRow>(`${BASE}/content/${kind}/${id}`); }
  createDrug(kind: HdDrugKind, body: Record<string, unknown>): Observable<HdDrugRow> { return this.api.post<HdDrugRow>(`${BASE}/content/${kind}`, body); }
  updateDrug(kind: HdDrugKind, id: number, body: Record<string, unknown>): Observable<HdDrugRow> { return this.api.patch<HdDrugRow>(`${BASE}/content/${kind}/${id}`, body); }
  approveDrug(kind: HdDrugKind, id: number): Observable<HdDrugRow> { return this.api.post<HdDrugRow>(`${BASE}/content/${kind}/${id}/approve`); }
  archiveDrug(kind: HdDrugKind, id: number): Observable<HdDrugRow> { return this.api.post<HdDrugRow>(`${BASE}/content/${kind}/${id}/archive`); }

  // ---- P3 E: medication review
  medReviewSettings(): Observable<HdMedReviewSetting[]> {
    return this.api.get<unknown>(`${BASE}/medication-review/settings`).pipe(map(listOf<HdMedReviewSetting>));
  }
  setMedReviewSetting(specialtyId: number, on: boolean): Observable<HdMedReviewSetting> {
    return this.api.put<HdMedReviewSetting>(`${BASE}/medication-review/settings/${specialtyId}`, { can_authorise_medication_changes: on });
  }
  medReviewCounts(): Observable<Record<string, HdCountGroup & Record<string, unknown>>> {
    return this.api.get<Record<string, HdCountGroup & Record<string, unknown>>>(`${BASE}/medication-review/counts`);
  }

  // ---- P3 F: coordination
  labAlerts(query: HdQuery): Observable<PagedResult<HdLabAlert>> { return this.api.getPaged<HdLabAlert>(`${BASE}/coordination/lab-critical-alerts`, clean(query)); }
  referrals(query: HdQuery): Observable<PagedResult<HdReferral>> { return this.api.getPaged<HdReferral>(`${BASE}/coordination/referrals`, clean(query)); }
  closeSafetyEvent(id: number, note: string): Observable<HdSafetyEvent> {
    return this.api.post<HdSafetyEvent>(`${BASE}/coordination/safety-events/${id}/close`, { note });
  }

  // ---- P3 H: handovers and the lead physician
  handovers(query: HdQuery): Observable<PagedResult<HdHandover>> { return this.api.getPaged<HdHandover>(`${BASE}/handovers`, clean(query)); }
  handover(id: number): Observable<HdHandover> { return this.api.get<HdHandover>(`${BASE}/handovers/${id}`); }
  medicalHandover(requestId: number, body: { membership_id: number; reason?: string | null }): Observable<{ care_request: { id: number; status: string; care_specialty_id: number; care_membership_id: number }; handover: HdHandover | null }> {
    return this.api.post(`${BASE}/requests/${requestId}/medical-handover`, body);
  }
  leadPhysician(patientId: number): Observable<HdLeadPhysician> { return this.api.get<HdLeadPhysician>(`${BASE}/patients/${patientId}/lead-physician`); }
  setLeadPhysician(patientId: number, careRequestId: number | null): Observable<HdLeadPhysician> {
    return this.api.put<HdLeadPhysician>(`${BASE}/patients/${patientId}/lead-physician`, { care_request_id: careRequestId });
  }

  // ---- P3 L/M: snapshot break-glass (a POST on purpose: the reason never goes in a URL)
  snapshotBreakGlass(type: HdSnapshotType, id: number, reason: string): Observable<HdSnapshot> {
    return this.api.post<HdSnapshot>(`${BASE}/snapshots/${type}/${id}/break-glass`, { reason });
  }
  /** The report PDF or the prescription file, as a blob. Never cached. */
  snapshotFile(type: 'report' | 'prescription', id: number, reason: string, download = false): Observable<Blob> {
    return this.http.post(`${this.api.baseUrl}${BASE}/snapshots/${type}/${id}/break-glass/file`, download ? { reason, download: true } : { reason }, { responseType: 'blob' });
  }
  // ---- P4 C: clinical lists (follow-up checks, symptoms, milestones)
  catalogueItems(query: HdQuery): Observable<PagedResult<HdCatalogueItem>> { return this.api.getPaged<HdCatalogueItem>(`${BASE}/content/catalogue-items`, clean(query)); }
  catalogueItem(id: number): Observable<HdCatalogueItem> { return this.api.get<HdCatalogueItem>(`${BASE}/content/catalogue-items/${id}`); }
  createCatalogueItem(body: Record<string, unknown>): Observable<HdCatalogueItem> { return this.api.post<HdCatalogueItem>(`${BASE}/content/catalogue-items`, body); }
  updateCatalogueItem(id: number, body: Record<string, unknown>): Observable<HdCatalogueItem> { return this.api.patch<HdCatalogueItem>(`${BASE}/content/catalogue-items/${id}`, body); }
  approveCatalogueItem(id: number): Observable<HdCatalogueItem> { return this.api.post<HdCatalogueItem>(`${BASE}/content/catalogue-items/${id}/approve`); }
  archiveCatalogueItem(id: number): Observable<HdCatalogueItem> { return this.api.post<HdCatalogueItem>(`${BASE}/content/catalogue-items/${id}/archive`); }

  // ---- P4 I: HAYAI exercise library (multipart: name, regions, how-to, a photo and a video)
  exerciseItems(query: HdQuery): Observable<PagedResult<HdExerciseItem>> { return this.api.getPaged<HdExerciseItem>(`${BASE}/content/exercise-items`, clean(query)); }
  exerciseItem(id: number): Observable<HdExerciseItem> { return this.api.get<HdExerciseItem>(`${BASE}/content/exercise-items/${id}`); }
  createExerciseItem(form: FormData): Observable<HdExerciseItem> { return this.api.postMultipart<HdExerciseItem>(`${BASE}/content/exercise-items`, form); }
  /** The POST mirror of PATCH, so files can go with it. */
  updateExerciseItem(id: number, form: FormData): Observable<HdExerciseItem> { return this.api.postMultipart<HdExerciseItem>(`${BASE}/content/exercise-items/${id}/update`, form); }
  approveExerciseItem(id: number): Observable<HdExerciseItem> { return this.api.post<HdExerciseItem>(`${BASE}/content/exercise-items/${id}/approve`); }
  archiveExerciseItem(id: number): Observable<HdExerciseItem> { return this.api.post<HdExerciseItem>(`${BASE}/content/exercise-items/${id}/archive`); }
  /** The protected photo or video, through the auth interceptor. */
  exerciseMedia(id: number, kind: 'image' | 'video'): Observable<Blob> {
    return this.http.get(`${this.api.baseUrl}${BASE}/content/exercise-items/${id}/media/${kind}`, { responseType: 'blob' });
  }

  // ---- P4 D: smart device counts (no patient, no value, no device name)
  deviceStats(): Observable<HdDeviceStats> { return this.api.get<HdDeviceStats>(`${BASE}/devices/stats`); }

  // ---- P5 E: hospital discharges (coordination, metadata only)
  hospitalDischarges(query: HdQuery): Observable<PagedResult<HdDischarge>> { return this.api.getPaged<HdDischarge>(`${BASE}/coordination/hospital-discharges`, clean(query)); }
  hospitalDischarge(id: number): Observable<HdDischarge> { return this.api.get<HdDischarge>(`${BASE}/coordination/hospital-discharges/${id}`); }

  // ---- P5 L: sponsors
  sponsors(query: HdQuery): Observable<PagedResult<HdSponsor>> { return this.api.getPaged<HdSponsor>(`${BASE}/sponsors`, clean(query)); }
  sponsor(id: number): Observable<HdSponsor> { return this.api.get<HdSponsor>(`${BASE}/sponsors/${id}`); }
  createSponsor(body: Record<string, unknown>): Observable<HdSponsor> { return this.api.post<HdSponsor>(`${BASE}/sponsors`, body); }
  updateSponsor(id: number, body: Record<string, unknown>): Observable<HdSponsor> { return this.api.patch<HdSponsor>(`${BASE}/sponsors/${id}`, body); }
  setSponsorStatus(id: number, on: boolean): Observable<HdSponsor> { return this.api.post<HdSponsor>(`${BASE}/sponsors/${id}/${on ? 'activate' : 'suspend'}`); }
  issueVouchers(id: number, body: Record<string, unknown>): Observable<HdVoucherBatch> { return this.api.post<HdVoucherBatch>(`${BASE}/sponsors/${id}/vouchers`, body); }
  vouchers(id: number, query: HdQuery): Observable<PagedResult<HdVoucher>> { return this.api.getPaged<HdVoucher>(`${BASE}/sponsors/${id}/vouchers`, clean(query)); }
  revokeVoucher(voucherId: number): Observable<HdVoucher> { return this.api.post<HdVoucher>(`${BASE}/vouchers/${voucherId}/revoke`); }
  sponsorReport(id: number, month: string | null): Observable<HdSponsorReport> { return this.api.get<HdSponsorReport>(`${BASE}/sponsors/${id}/report`, clean({ month })); }
  /** The sponsor's figures only, never `internal`. A blob request: the token must go with it. */
  sponsorReportCsv(id: number, month: string | null): Observable<Blob> {
    const q = month ? `?month=${encodeURIComponent(month)}` : '';
    return this.http.get(`${this.api.baseUrl}${BASE}/sponsors/${id}/report.csv${q}`, { responseType: 'blob' });
  }
  unsettled(id: number, to: string | null): Observable<{ data: HdUnsettledRow[]; meta: HdUnsettledMeta | undefined }> {
    return this.api.getWithMeta<HdUnsettledRow[], HdUnsettledMeta>(`${BASE}/sponsors/${id}/unsettled`, clean({ to }));
  }
  settle(id: number, body: { subscription_ids: number[]; reference: string; note: string | null }): Observable<HdSettlement> {
    return this.api.post<HdSettlement>(`${BASE}/sponsors/${id}/settlements`, body);
  }
  settlements(id: number, query: HdQuery): Observable<PagedResult<HdSettlement>> { return this.api.getPaged<HdSettlement>(`${BASE}/sponsors/${id}/settlements`, clean(query)); }
}

// ---------------------------------------------------------------- P4 types

export const HD_CATALOGUE_KINDS = ['followup_check', 'symptom', 'milestone', 'discharge_problem', 'preop_item', 'wound_type', 'dressing_type', 'assessment_instrument'] as const;
export type HdCatalogueKind = typeof HD_CATALOGUE_KINDS[number];
/** Groups per kind; a symptom has none. */
export const HD_CATALOGUE_GROUPS: Record<HdCatalogueKind, readonly string[]> = {
  followup_check: ['complication', 'preventive', 'chronic', 'vaccination', 'other'],
  symptom: [],
  milestone: ['motor', 'language', 'social', 'cognitive', 'other'],
  discharge_problem: [],
  /** P5: the group decides the preop line kind; `other` is never offered to a line. */
  preop_item: ['document', 'investigation', 'consultation', 'preparation', 'other'],
  wound_type: [],
  dressing_type: [],
  assessment_instrument: ['pressure_injury', 'functional', 'cognitive', 'psychological', 'quality_of_life', 'swallowing', 'muscle_strength', 'other']
};
/** Contexts: symptoms only. */
export const HD_SYMPTOM_CONTEXTS = ['cycle', 'pregnancy', 'general'] as const;
/** Contexts per kind: symptoms, and (P5) problems after discharge. Empty: refused. */
export const HD_CATALOGUE_CONTEXTS: Record<HdCatalogueKind, readonly string[]> = {
  followup_check: [], symptom: HD_SYMPTOM_CONTEXTS, milestone: [],
  discharge_problem: ['surgery', 'icu'], preop_item: [], wound_type: [], dressing_type: [], assessment_instrument: []
};
/** The source text every P4 seed row carries. */
export const HD_P4_SEED_SOURCE = 'HAYAI P4 structure (awaiting medical team approval)';
/** Every seed source text that means "drafted by HAYAI, waiting for the medical team". */
export const HD_SEED_SOURCES = [HD_P4_SEED_SOURCE, 'HAYAI P5 structure (awaiting medical team approval)', 'Published instrument (awaiting medical team approval)'];
/** A `source_ref` the medical team must check first. */
export const HD_REF_TO_CONFIRM = 'reference to be confirmed by the medical team';

export interface HdCatalogueItem {
  id: number;
  kind: HdCatalogueKind | string;
  kind_label?: string;
  key: string;
  name?: string;
  name_en: string;
  name_ar: string;
  group: string | null;
  group_label?: string | null;
  contexts: string[] | null;
  context_labels?: string[] | null;
  specialty_keys: string[] | null;
  sort_order: number;
  source: string | null;
  source_ref: string | null;
  approval_status: HdApproval;
  approval_status_label?: string;
  editor_user_ids?: number[];
  created_by: number | null;
  updated_by?: number | null;
  approved_by: number | null;
  approved_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HdExerciseItem {
  id: number;
  scope?: string;
  name?: string;
  name_en: string | null;
  name_ar: string | null;
  body_regions: { key: string; label?: string }[];
  instructions?: string | null;
  instructions_en: string | null;
  instructions_ar: string | null;
  has_image: boolean;
  has_video: boolean;
  image_url?: string | null;
  video_url?: string | null;
  approval_status: HdApproval;
  approval_status_label?: string;
  approved_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  source: string | null;
  source_ref: string | null;
  created_by: number | null;
  updated_by: number | null;
  approved_by: number | null;
  /** A draft the signed-in admin wrote none of: the only time Approve shows. */
  approvable_by_me: boolean;
}

export const HD_DEVICE_STATUSES = ['not_connected', 'connected', 'disconnected', 'unavailable'] as const;
export interface HdDeviceStats {
  connections: { platform: string; platform_label?: string; statuses: Partial<Record<string, number>> }[];
  phones: { android_reported: number; without_google_services: number; health_connect_unavailable: number };
  readings: { metric: string; metric_label?: string; last_7_days: number; last_30_days: number }[];
  generated_at: string;
}

// ---------------------------------------------------------------- P5 types

export const HD_DISCHARGE_STATUSES = ['sent', 'claimed', 'enrolled', 'declined', 'expired', 'cancelled'] as const;
export const HD_DISCHARGE_KINDS = ['surgery', 'icu'] as const;
export interface HdDischarge {
  id: number;
  hospital: { id: number | null; name: string } | null;
  kind: string; kind_label?: string;
  status: string; hospital_status: string;
  discharged_on: string; created_at: string;
  claimed_at: string | null; enrolled_at: string | null; declined_at: string | null; expired_at: string | null; cancelled_at: string | null;
  care_request_id: number | null;
  documents_count: number;
}

export const HD_SPONSOR_KINDS = ['hospital', 'insurance', 'corporate'] as const;
export type HdSponsorKind = typeof HD_SPONSOR_KINDS[number];
/** Each kind pays for exactly one package type. */
export const HD_SPONSOR_PACKAGE_TYPE: Record<HdSponsorKind, string> = { hospital: 'hospital_sponsored', insurance: 'insurance_sponsored', corporate: 'corporate' };
export interface HdSponsor {
  id: number; kind: HdSponsorKind | string; kind_label?: string;
  name: string; name_en: string; name_ar: string;
  hospital_id: number | null; hospital_name: string | null;
  insurance_provider_id: number | null; insurance_provider_name: string | null;
  package_type: string;
  contact_name: string | null; contact_phone: string | null; contact_email: string | null;
  status: 'active' | 'suspended' | string; status_label?: string;
  voucher_cap: number; notes: string | null;
  created_at: string; updated_at: string;
}
export interface HdVoucherBatch {
  batch_id: string; count: number;
  package: { id: number; title: string } | null;
  expires_at: string;
  vouchers: { id: number; code: string }[];
}
export const HD_VOUCHER_STATUSES = ['issued', 'redeemed', 'expired', 'revoked'] as const;
export interface HdVoucher {
  id: number; code_last4: string; batch_id: string | null;
  package: { id: number; title: string } | null;
  status: string; status_label?: string; state: 'open' | 'closed' | string;
  is_bound_to_phone: boolean; care_hospital_discharge_id: number | null; is_bound_to_discharge: boolean;
  issued_by: string; issued_by_label?: string;
  care_subscription_id: number | null;
  issued_at: string; expires_at: string; redeemed_at: string | null; revoked_at: string | null;
}
/** A count the sponsor may see: a number, `"<N"`, or `null` (hidden). Shown as sent. */
export type HdSmallCount = number | string | null;
export interface HdReportPackageRow { package: { id: number; title: string } | null; specialty: { id: number; name: string } | null; started: HdSmallCount; }
export interface HdSponsorReport {
  sponsor: { id: number; kind: string; kind_label?: string; name: string };
  month: string;
  period: { from: string; to: string; time_zone: string };
  available_months: string[];
  published_at: string | null;
  min_group: number;
  vouchers: { issued: HdSmallCount; redeemed: HdSmallCount; expired: HdSmallCount; revoked: HdSmallCount };
  subscriptions: { started: HdSmallCount };
  by_package: HdReportPackageRow[];
  by_package_suppressed: boolean;
  internal?: {
    internal_only: boolean; notice: string; as_of: string;
    vouchers: Record<string, number | null>;
    subscriptions: Record<string, number | null>;
    by_package: HdReportPackageRow[];
    usage: Record<string, number | null>;
    amounts: { due: string; settled: string; currency: string };
  } | null;
}
export interface HdUnsettledRow {
  subscription_id: number;
  package: { id: number; title: string } | null;
  specialty: { id: number; name: string } | null;
  status: string; started_at: string | null;
  amount: string; currency: string; account_deleted: boolean;
}
export interface HdUnsettledMeta { count: number; shown: number; total: string; currency: string; limit: number; }
export interface HdSettlement {
  id: number; care_sponsor_id: number; reference: string;
  total: string; currency: string; subscriptions_count: number;
  note: string | null; settled_by: number | null; settled_by_name: string | null; settled_at: string;
}

/** Drops empty filters; booleans go as 1 / 0, the way the API reads them. */
function clean(q: HdQuery): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(q)) {
    if (v === null || v === undefined || v === '') continue;
    out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  }
  return out;
}

/** A list the contract leaves unshaped: a bare array, or under `messages` / `items` / `data`. */
function listOf<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  const o = v as Record<string, unknown> | null;
  for (const k of ['messages', 'items', 'data']) if (o && Array.isArray(o[k])) return o[k] as T[];
  return [];
}
