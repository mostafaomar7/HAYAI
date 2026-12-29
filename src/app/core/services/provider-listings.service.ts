import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiService } from './api.service';
import { UserResource } from './users.service';

/**
 * "Remove listing": takes one listing of a provider off the patient app. The
 * account, login, plan, data and past requests stay; "Restore" brings the same
 * listing back (same id, services and prices).
 *
 *   GET    /admin/{area}/{id}/listings
 *   DELETE /admin/{area}/{id}/listings/{type}/{listingId}
 *   POST   /admin/{area}/{id}/listings/{type}/{listingId}/restore
 *
 * `{type}` and `{listingId}` come from the list as they are — never built here.
 * Each call answers with the row (the list with rows). Errors: 409
 * `PROVIDER_HAS_OPEN_REQUESTS` / `HOME_CARE_HAS_OPEN_REQUESTS` (show `message`,
 * which follows Accept-Language), 404 when the listing is not this provider's.
 */
export type ListingArea = Exclude<UserResource, 'patients' | 'tourists'>;

export const LISTING_AREAS: readonly ListingArea[] = [
  'doctors', 'hospitals', 'senior-care', 'clinics', 'pharmacies', 'labs', 'medical-issuance',
  'home-care', 'physical-therapy', 'employment-offices', 'medical-devices'
];

/** A senior care center comes back as `hospital`. */
export const LISTING_TYPES = [
  'hospital', 'clinic', 'doctor', 'icu', 'medical_tourism', 'home_care', 'pharmacy', 'lab',
  'physical_therapy', 'medical_devices', 'insurance', 'employment_office'
] as const;

export type ListingHiddenReason = 'no_plan' | 'module_closed' | 'removed_by_provider' | 'removed_by_admin';

export interface ProviderListing {
  type: string;
  id: number;
  name: string | null;
  listing_hidden: boolean;
  hidden_reason: ListingHiddenReason | string | null;
  /** Decides the button: false → "Remove listing", true → "Restore". */
  removed: boolean;
  open_requests_count: number | null;
}

@Injectable({ providedIn: 'root' })
export class ProviderListingsService {
  private api = inject(ApiService);

  private base(area: ListingArea, id: number): string { return `/admin/${area}/${id}/listings`; }

  list(area: ListingArea, id: number): Observable<ProviderListing[]> {
    return this.api.get<ProviderListing[] | { data?: ProviderListing[] } | null>(this.base(area, id)).pipe(
      map(r => (Array.isArray(r) ? r : (r && Array.isArray(r.data) ? r.data : [])))
    );
  }

  remove(area: ListingArea, id: number, l: ProviderListing): Observable<ProviderListing> {
    return this.api.delete<ProviderListing>(`${this.base(area, id)}/${encodeURIComponent(l.type)}/${l.id}`);
  }

  restore(area: ListingArea, id: number, l: ProviderListing): Observable<ProviderListing> {
    return this.api.post<ProviderListing>(`${this.base(area, id)}/${encodeURIComponent(l.type)}/${l.id}/restore`);
  }
}
