import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, PagedResult } from './api.service';

export type NotificationCategory = 'userActivity' | 'system';

export interface SystemNotification {
  id: number;
  type: string;
  title: string;
  description: string;
  timestamp: string;
  relative_time: string;
  unread: boolean;
  category: NotificationCategory;
  link: string | null;
  data?: SystemNotificationData | null;
}

/**
 * Since 2026-10-16 every admin alert carries the dashboard route it opens and
 * the permission it was routed by. Older rows have neither.
 */
export interface SystemNotificationData {
  /** `/dashboard/activity/pharmacy_order/12`, `/dashboard/reports/4`, … */
  dashboard_path?: string | null;
  /** `pharmacies.view`; null means super-admins only. */
  permission?: string | null;
  record_type?: string;
  record_id?: number | string;
  [key: string]: unknown;
}

export interface UnreadCount {
  userActivity: number;
  system: number;
  total: number;
}

export type BroadcastGender = 'male' | 'female';

/**
 * The API's account-type id, and the name this dashboard already uses for it.
 *
 * The ids come from `/lookups/user-types`. Since backend `5d94459`
 * (2026-10-15) its `label` follows `Accept-Language` too, and the screen
 * falls back to it for any id missing here; these keys stay so the words
 * match the rest of this dashboard. The API now rejects an unknown id (422
 * under `target_audience.userTypes.{i}`), and its accepted values and this
 * lookup come from one list on the server.
 *
 * Note the three that do not match the names used elsewhere in this
 * dashboard: `pharmacies`, `labs_radiology` and `medical_insurance`.
 */
export const USER_TYPE_LABEL: Record<string, string> = {
  patient: 'users.patient.title',
  tourist: 'users.tourist.title',
  doctor: 'users.doctor.title',
  hospital: 'users.hospital.title',
  senior_care: 'users.senior_care.title',
  clinic: 'users.clinic.title',
  pharmacies: 'users.pharmacy.title',
  labs_radiology: 'users.lab.title',
  medical_insurance: 'users.issuance.title',
  home_care: 'users.home_care.title',
  physical_therapy: 'users.therapy.title',
  employment_office: 'users.employment.title',
  medical_devices: 'users.medical_devices.title',
  admin: 'notif.send.type.admin'
};

export interface BroadcastTarget {
  type: 'all' | 'user_type' | 'segment';
  /** Values from `/lookups/user-types` — NOT the names this dashboard uses
   *  elsewhere. The API calls them `pharmacies`, `labs_radiology` and
   *  `medical_insurance`; sending `pharmacy`, `lab` or `medical_issuance` is
   *  accepted and reaches nobody. */
  userTypes?: string[];
  /** Narrows `patient` and `tourist` only; every other selected type is
   *  untouched. An account with no gender recorded matches neither value. */
  genders?: BroadcastGender[];
  /** Both narrow `doctor` only, and a doctor matches either one. */
  specialtyIds?: number[];
  subspecialtyIds?: number[];
}

/**
 * A doctor specialty or subspecialty as `/doctor/specialties` serves it.
 *
 * `/doctor/specialties`, which the backend confirmed as the picker's source.
 * `/lookups/doctor-specialties` is localized too since `5d94459`, but this
 * one carries both names and `has_subspecialties`.
 */
export interface DoctorSpecialty {
  id: number;
  code?: string;
  name: string;
  name_en?: string;
  name_ar?: string;
  specialty_id?: number;
  has_subspecialties?: boolean;
}

/**
 * One specialty as the broadcast picker gets it, with its subspecialties
 * nested and the doctors each one reaches. Same order as sign-up.
 */
export interface BroadcastSpecialty extends DoctorSpecialty {
  /** Doctors under the specialty, whatever their subspecialty; blocked ones left out. */
  doctors_count?: number;
  /** Stays true even when `with_doctors=1` filtered every subspecialty out. */
  has_subspecialties?: boolean;
  subspecialties?: (DoctorSpecialty & { doctors_count?: number })[];
}

export interface BroadcastPreview {
  total: number;
  /**
   * Per type. Comes back as an empty JSON array rather than an empty object
   * when nothing matches, so it is read through `Object.entries`, which is
   * right either way.
   */
  by_user_type: Record<string, number> | never[];
}

export interface BroadcastRequest {
  title: string;
  body: string;
  /**
   * Optional. A full `http(s)` URL, at most 255 characters; the apps show an
   * "Open link" button for it. The API enforces the same rule since
   * `5d94459` (422 under `link`); the form checks it first so the error
   * appears before the request.
   */
  link?: string | null;
  target_audience: BroadcastTarget;
  /**
   * Set to schedule instead of sending now: `YYYY-MM-DD HH:mm`, read by the
   * server as Cairo time (ISO 8601 with an offset works too). Future, within
   * a year; seconds are dropped. With it the answer is 201 `scheduled`;
   * without it 202 and sent at once, as before.
   */
  scheduled_at?: string;
}

/** Since 2026-12-06. Every broadcast stored before that is `sent`. */
export type BroadcastStatus = 'scheduled' | 'sent' | 'cancelled';

/** Only the fields sent change. Accepted while the broadcast is `scheduled`. */
export type BroadcastUpdate = Partial<BroadcastRequest>;

/** The 422 for editing or cancelling one that already went out or was cancelled. */
export const BROADCAST_NOT_SCHEDULED = 'BROADCAST_NOT_SCHEDULED';

export interface BroadcastResponse {
  id: number;
  title: string;
  body: string;
  /** `null` when none was sent; absent entirely on a broadcast stored before
   *  the field existed, which is every row on production today. */
  link?: string | null;
  target_audience: BroadcastTarget;
  queued_recipients: number;
  sent_by: number;
  /** Null until it goes out. */
  sent_at: string | null;
  /** Absent on a server from before 2026-12-06: read that as `sent`. */
  status?: BroadcastStatus;
  scheduled_at?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: number | null;
  created_at?: string;
}

/**
 * A notification's `link` is an API path — `/admin/doctors/6` — and the
 * dashboard has no `/admin` route at all, so following one landed on the
 * wildcard and redirected to the dashboard home. Every link points at an
 * account, and the one screen that opens an account by any of these ids is the
 * activity timeline, which needs to be told which table the id belongs to.
 *
 * The API's own segment names are the keys, `medical-insurance` included —
 * that is what it sends, even though this dashboard calls the same thing
 * medical issuance.
 */
const LINK_ID_TYPE: Record<string, 'user' | 'organization' | 'facility' | 'doctor'> = {
  patients: 'user',
  tourists: 'user',
  doctors: 'doctor',
  hospitals: 'organization',
  'senior-care': 'organization',
  clinics: 'organization',
  pharmacies: 'facility',
  labs: 'facility',
  'medical-insurance': 'facility',
  'medical-issuance': 'facility',
  'home-care': 'facility',
  'physical-therapy': 'facility',
  'employment-offices': 'facility',
  'medical-devices': 'facility'
};

/**
 * HAYAI Doctors 1C alerts name their record in `data` (`package_id`,
 * `appointment_id`); used only when the alert has no `dashboard_path`.
 */
function hayaiDoctorsTarget(data?: SystemNotificationData | null, type?: string | null): string | null {
  const kind = type || (typeof data?.['type'] === 'string' ? data['type'] as string : '');
  const id = (k: string) => {
    const n = Number(data?.[k]);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  if (kind === 'hayai_care_custom_package_proposed') {
    const p = id('package_id');
    return '/dashboard/hayai-doctors/packages?tab=proposed' + (p ? `&open=${p}` : '');
  }
  if (kind === 'hayai_care_appointment_doctor_no_show') {
    const a = id('appointment_id');
    return '/dashboard/hayai-doctors/coordination?tab=appointments' + (a ? `&open=${a}` : '');
  }
  if (kind === 'hayai_care_support_requested') {
    const c = id('conversation_id');
    return '/dashboard/hayai-doctors/support' + (c ? `/${c}` : '');
  }
  if (kind === 'hayai_care_reply_overdue') {
    const r = id('care_request_id');
    return '/dashboard/hayai-doctors/coordination?tab=late' + (r ? `&open=${r}` : '');
  }
  // P3 J: the lab alerts and safety events lists have no id filter; the id highlights the row.
  if (kind === 'hayai_care_lab_critical_unacknowledged' || kind === 'hayai_care_lab_critical_withdrawn') {
    const a = id('lab_critical_alert_id');
    return '/dashboard/hayai-doctors/coordination?tab=lab' + (a ? `&lab_critical_alert_id=${a}` : '');
  }
  if (kind === 'hayai_care_side_effect_unrouted') {
    const e = id('safety_event_id');
    return '/dashboard/hayai-doctors/coordination?tab=urgent' + (e ? `&safety_event_id=${e}` : '');
  }
  // Any other HAYAI Doctors staff alert (the break-glass one included): its own path, routed
  // by the dashboard, or the HAYAI Doctors home.
  if (kind.startsWith('hayai_care_') || data?.['module'] === 'hayai_doctors') {
    const p = data?.dashboard_path;
    return typeof p === 'string' && p.startsWith('/dashboard/hayai-doctors') ? p : '/dashboard/hayai-doctors';
  }
  return null;
}

/**
 * P3 J: a HAYAI Doctors staff alert names the area permission it was routed by
 * (`<area>.view`, null = super admins). Hide what this admin cannot open.
 * Alerts of other modules are left to the server.
 */
export function hdNotificationVisible(
  n: Pick<SystemNotification, 'type' | 'data'>,
  can: (area: string, level: 'view' | 'manage') => boolean,
  isSuperAdmin: boolean
): boolean {
  const d = n.data;
  if (!(d?.['module'] === 'hayai_doctors' || n.type?.startsWith('hayai_care_'))) return true;
  if (isSuperAdmin) return true;
  if (!d || !('permission' in d)) return true;
  const p = d.permission;
  if (p === null) return false;
  if (typeof p !== 'string') return true;
  const [area, level] = p.split('.');
  return can(area, level === 'manage' ? 'manage' : 'view');
}

/** API segments that have a dashboard screen of their own, not an account. */
const LINK_DIRECT_ROUTE: Record<string, string> = {
  'external-device-orders': '/dashboard/internal-devices/orders'
};

/**
 * Where a notification should actually open, or null when there is nowhere to
 * go. Null is deliberate: staying put beats redirecting to the dashboard home,
 * which is what made a notification look like it did nothing.
 */
export function notificationTarget(
  link: string | null | undefined,
  dashboardPath?: string | null,
  data?: SystemNotificationData | null,
  type?: string | null
): string | null {
  // The backend's own answer, when the alert has one (every alert since
  // 2026-10-16). It also covers reports, support tickets, deletion requests,
  // website leads and purchases, which the mapping below has no route for.
  // Only a dashboard route is followed; anything else falls back to the map.
  if (typeof dashboardPath === 'string' && dashboardPath.startsWith('/dashboard/')) return dashboardPath;
  const hd = hayaiDoctorsTarget(data, type);
  if (hd) return hd;
  if (!link) return null;
  // Already a dashboard route — pass it through, so this keeps working if the
  // backend starts sending real routes.
  if (link.startsWith('/dashboard/')) return link;

  // External medical devices: `group_order.completed`, `cost_rejected` and
  // `all_approved` open the round. Two segments deep, so the account pattern
  // below would not match it.
  const round = /^\/admin\/external-devices\/group-orders\/(\d+)$/.exec(link);
  if (round) return `/dashboard/group-orders/${round[1]}`;

  const m = /^\/admin\/([a-z-]+)\/(\d+)$/.exec(link);
  if (!m) return null;

  // Not every link points at an account. An order has a screen of its own,
  // and sending it to the buyer's activity timeline would answer a different
  // question than the one the notification asked.
  const direct = LINK_DIRECT_ROUTE[m[1]];
  if (direct) return `${direct}/${m[2]}`;

  const idType = LINK_ID_TYPE[m[1]];
  if (!idType) return null;

  // Patients and tourists are listed by user id, so the endpoint infers it;
  // everything else has to say which table the id came from.
  const query = idType === 'user' ? '' : `?id_type=${idType}`;
  return `/dashboard/users/${m[2]}/activity${query}`;
}

@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private api = inject(ApiService);

  list(params: {
    category?: NotificationCategory;
    unread_only?: boolean;
    page?: number;
    per_page?: number;
  } = {}): Observable<PagedResult<SystemNotification>> {
    return this.api.getPaged<SystemNotification>('/admin/notifications/system', params);
  }

  unreadCount(): Observable<UnreadCount> {
    return this.api.get<UnreadCount>('/admin/notifications/system/unread-count');
  }

  markRead(id: number): Observable<{ id: number; unread: boolean }> {
    return this.api.patch<{ id: number; unread: boolean }>(
      `/admin/notifications/system/${id}/read`,
      {}
    );
  }

  markAllRead(category?: NotificationCategory): Observable<{ marked_read: number }> {
    const qs = category ? `?category=${category}` : '';
    return this.api.patch<{ marked_read: number }>(
      `/admin/notifications/system/mark-all-read${qs}`,
      {}
    );
  }

  broadcast(body: BroadcastRequest): Observable<BroadcastResponse> {
    return this.api.post<BroadcastResponse>('/admin/notifications/broadcast', body);
  }

  /**
   * The sign-up taxonomy, both levels in one call (backend, 2026-11-02).
   * `withDoctors` keeps only what registered doctors actually picked.
   */
  broadcastSpecialties(withDoctors: boolean): Observable<BroadcastSpecialty[]> {
    return this.api.get<BroadcastSpecialty[]>(
      '/admin/notifications/broadcast/doctor-specialties',
      withDoctors ? { with_doctors: 1 } : {}
    );
  }

  specialties(): Observable<DoctorSpecialty[]> {
    return this.api.get<DoctorSpecialty[]>('/doctor/specialties');
  }

  subspecialties(specialtyId: number): Observable<DoctorSpecialty[]> {
    return this.api.get<DoctorSpecialty[]>(`/doctor/specialties/${specialtyId}/subspecialties`);
  }

  /**
   * The count a send would reach, before sending. Same rules and same query as
   * the broadcast itself, so the number shown is the number delivered. Sends
   * nothing.
   */
  broadcastPreview(target: BroadcastTarget): Observable<BroadcastPreview> {
    return this.api.post<BroadcastPreview>(
      '/admin/notifications/broadcast/preview',
      { target_audience: target }
    );
  }

  /** `status=scheduled` comes back in sending order, soonest first. */
  broadcastHistory(
    query: { page?: number; per_page?: number; status?: BroadcastStatus } = {}
  ): Observable<PagedResult<BroadcastResponse>> {
    return this.api.getPaged<BroadcastResponse>('/admin/notifications/broadcast/history', query);
  }

  broadcastGet(id: number): Observable<BroadcastResponse> {
    return this.api.get<BroadcastResponse>(`/admin/notifications/broadcast/${id}`);
  }

  /** 422 `BROADCAST_NOT_SCHEDULED` once it has gone out or was cancelled. */
  broadcastUpdate(id: number, body: BroadcastUpdate): Observable<BroadcastResponse> {
    return this.api.patch<BroadcastResponse>(`/admin/notifications/broadcast/${id}`, body);
  }

  /** The row stays in the history as `cancelled`. */
  broadcastCancel(id: number): Observable<BroadcastResponse> {
    return this.api.post<BroadcastResponse>(`/admin/notifications/broadcast/${id}/cancel`);
  }
}
