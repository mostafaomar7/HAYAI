import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, PagedResult } from './api.service';
import { DoctorItem } from './users.service';

/**
 * One doctor, CRM style — backend contract of 2026-12-06; papers as of
 * 2026-12-09 (several files per paper, and the optional clinic licence).
 *
 * Reading needs `doctors.view`; saving, reviewing or deleting a paper needs
 * `doctors.manage`.
 */

export type DoctorDocumentType = 'syndicate_card' | 'certificates' | 'national_id' | 'clinic_license';
/** The papers a doctor needs for approval. The clinic licence is optional. */
export const REQUIRED_DOCUMENT_TYPES: DoctorDocumentType[] = ['syndicate_card', 'certificates', 'national_id'];
export type DoctorDocumentStatus = 'pending' | 'verified' | 'rejected';

export interface DoctorDocument {
  id: number;
  document_type: DoctorDocumentType;
  document_type_label: string;
  /** A `/files/` reference: it needs the Bearer token, so it is fetched, never linked. */
  file_url: string;
  file_name: string | null;
  file_type: string | null;
  file_size: number | null;
  status: DoctorDocumentStatus;
  status_label: string;
  rejection_reason: string | null;
  /** `app`: the doctor or their clinic uploaded it in Partner. `dashboard`: an admin saved it. */
  source: 'app' | 'dashboard' | string;
  uploaded_by: { id: number; name: string } | null;
  reviewed_by: { id: number; name: string } | null;
  reviewed_at: string | null;
  uploaded_at: string | null;
}

/**
 * One paper type: syndicate card, certificates, national ID, clinic licence,
 * in that order. `documents` is every file of the type, oldest first, and is
 * empty until one is uploaded.
 */
export interface DoctorDocumentSlot {
  document_type: DoctorDocumentType;
  document_type_label: string;
  /** Needed for approval. False for the clinic licence. */
  required?: boolean;
  /** How many files the type takes. The server enforces it too. */
  max_files?: number;
  documents?: DoctorDocument[];
  /** The newest file. The API keeps it for older builds only: read `documents`. */
  document?: DoctorDocument | null;
}

/** A slot's files, also from an API that still sends only `document`. */
export function slotFiles(slot: DoctorDocumentSlot): DoctorDocument[] {
  if (Array.isArray(slot.documents)) return slot.documents;
  return slot.document ? [slot.document] : [];
}

/** A slot's limit: one file when an older API does not say. */
export function slotMax(slot: DoctorDocumentSlot): number {
  return slot.max_files && slot.max_files > 0 ? slot.max_files : 1;
}

export function slotRequired(slot: DoctorDocumentSlot): boolean {
  return slot.required ?? REQUIRED_DOCUMENT_TYPES.includes(slot.document_type);
}

export interface DoctorDetails extends DoctorItem {
  /** The uploaded papers only, same shape as a slot's `document`. */
  verification_documents?: DoctorDocument[];
}

export interface RequestPatient {
  patient_id: number | null;
  user_id: number | null;
  name: string | null;
  phone: string | null;
  country_code: string | null;
}

/** One request a patient sent this doctor. */
export interface DoctorRequestRow {
  id: number;
  type: string;
  type_label: string;
  status: string;
  status_label: string;
  /** The account that sent it. */
  patient: RequestPatient | null;
  /** What was typed on the request, which may be a relative. */
  patient_name: string | null;
  phone: string | null;
  clinic_branch_name: string | null;
  /** The booked time. Can be null. */
  scheduled_at: string | null;
  created_at: string | null;
  accepted_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  pricing: { price_after?: number | string | null; currency?: string | null; [k: string]: unknown } | null;
  /** Opens `/dashboard/activity/{type}/{id}`. */
  activity: { type: string; id: number } | null;
}

export interface DoctorOverview {
  doctor_id: number;
  requests: {
    total: number;
    open: number;
    /** May carry a legacy `accepted` key on old data: render whatever comes. */
    by_status: Record<string, number>;
    last_request_at: string | null;
  };
  patients: { total: number; managed_patients: number };
  bookings: { upcoming: number; next: DoctorRequestRow | null };
  /**
   * Paper types, over the required ones: `uploaded` has a file, `verified` has
   * every file verified. `files` counts every file, of every type.
   */
  documents: { required: number; uploaded: number; verified: number; missing: DoctorDocumentType[]; files?: number };
  recent_requests: DoctorRequestRow[];
}

export interface DoctorRequestsQuery {
  page?: number;
  per_page?: number;
  status?: string;
  type?: string;
  search?: string;
  /** `YYYY-MM-DD`, on the creation date. */
  from?: string;
  to?: string;
  /** Only future bookings, sorted by time. */
  upcoming?: 1;
  sort?: 'latest' | 'oldest' | 'scheduled_at';
}

export interface DoctorPatientRow {
  patient_id: number;
  /** Null for a deleted account. */
  user: {
    id: number;
    name: string | null;
    phone: string | null;
    country_code: string | null;
    email: string | null;
    gender: string | null;
    user_type: string | null;
  } | null;
  requests_count: number;
  last_request_at: string | null;
  next_booking_at: string | null;
}

export interface SaveDocumentRequest {
  document_type: DoctorDocumentType;
  /** Added to the files already saved: nothing is replaced. */
  files: File[];
  /** Default `verified`: the admin saves what they checked. Applies to every file sent. */
  status?: DoctorDocumentStatus;
  rejection_reason?: string;
}

/** jpg, jpeg, png or pdf, 10 MB at most: the API's own rule. */
export const DOCUMENT_ACCEPT = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const DOCUMENT_EXT = /\.(jpe?g|png|pdf)$/i;

export function documentFileProblem(file: File): 'type' | 'size' | null {
  if (!DOCUMENT_EXT.test(file.name)) return 'type';
  if (file.size > DOCUMENT_MAX_BYTES) return 'size';
  return null;
}

@Injectable({ providedIn: 'root' })
export class DoctorProfileService {
  private api = inject(ApiService);
  private http = inject(HttpClient);

  details(id: number): Observable<DoctorDetails> {
    return this.api.get<DoctorDetails>(`/admin/doctors/${id}`);
  }

  documents(id: number): Observable<DoctorDocumentSlot[]> {
    return this.api.get<DoctorDocumentSlot[]>(`/admin/doctors/${id}/documents`);
  }

  /**
   * Adds files to a paper type and answers with the whole slot. Never touches
   * the doctor's approval. A type over its limit is a 422 under `files`; a bad
   * file is a 422 under `files.0`, `files.1`…
   */
  saveDocuments(id: number, req: SaveDocumentRequest): Observable<DoctorDocumentSlot> {
    const form = new FormData();
    form.append('document_type', req.document_type);
    form.append('mode', 'add');
    for (const file of req.files) form.append('files[]', file, file.name);
    if (req.status) form.append('status', req.status);
    if (req.rejection_reason) form.append('rejection_reason', req.rejection_reason);
    return this.api.postMultipart<DoctorDocumentSlot>(`/admin/doctors/${id}/documents`, form);
  }

  /** Rejecting without a reason is a 422 under `rejection_reason`. */
  reviewDocument(
    id: number,
    documentId: number,
    body: { status: DoctorDocumentStatus; rejection_reason?: string }
  ): Observable<DoctorDocument> {
    return this.api.patch<DoctorDocument>(`/admin/doctors/${id}/documents/${documentId}`, body);
  }

  /** The file is removed for good. */
  deleteDocument(id: number, documentId: number): Observable<unknown> {
    return this.api.delete<unknown>(`/admin/doctors/${id}/documents/${documentId}`);
  }

  /** Through `HttpClient`, so the auth interceptor adds the Bearer token a plain link would not carry. */
  fetchFile(url: string): Observable<Blob> {
    return this.http.get(url, { responseType: 'blob' });
  }

  overview(id: number): Observable<DoctorOverview> {
    return this.api.get<DoctorOverview>(`/admin/doctors/${id}/overview`);
  }

  requests(id: number, query: DoctorRequestsQuery): Observable<PagedResult<DoctorRequestRow>> {
    return this.api.getPaged<DoctorRequestRow>(`/admin/doctors/${id}/requests`, query);
  }

  patients(id: number, query: { page?: number; per_page?: number; search?: string }): Observable<PagedResult<DoctorPatientRow>> {
    return this.api.getPaged<DoctorPatientRow>(`/admin/doctors/${id}/patients`, query);
  }
}
