import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';

/**
 * Map pins for doctors and clinic branches (backend contract 2026-12-04).
 *
 * The patient app opens Google Maps only at coordinates, so a doctor or branch
 * without a pin cannot be reached from the app. These routes let an admin set
 * or correct one. The doctor routes need the `doctors` area, the branch
 * routes the `hospitals` area.
 */

/**
 * The Google place matched to a pin (its own contract, live since 2026-12-04).
 * Moving a pin drops it: the PATCH answer has `google_place_id: null` and
 * `google_place_status: "pending"` until the server looks it up again.
 * `google_maps_url` is used as given; null means no place.
 */
export interface GooglePlace {
  google_place_id?: string | null;
  google_place_name?: string | null;
  google_place_status?: string | null;
  google_place_checked_at?: string | null;
  google_maps_url?: string | null;
}

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface DoctorPin extends GooglePlace {
  id: number;
  name: string;
  /** True for a doctor of a clinic: their pin is the branch's, not their own. */
  is_clinic_owned: boolean;
  clinic_id: number | null;
  location_text: string | null;
  latitude: number | null;
  longitude: number | null;
  has_pin: boolean;
  /** False for a clinic doctor: `PATCH doctors/{id}/pin` answers PIN_FROM_BRANCH. */
  pin_editable: boolean;
}

export interface DoctorPlace extends GooglePlace {
  id: number;
  name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  /** The link the doctor saved in Partner: pre-fills the picker's paste field. */
  map_url: string | null;
  has_pin: boolean;
}

/** Only the place id and name here; the branch's status is on the clinic's card. */
export interface DoctorBranch extends Pick<GooglePlace, 'google_place_id' | 'google_place_name'> {
  branch_id: number;
  branch_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  is_primary: boolean;
  has_pin: boolean;
}

export interface DoctorLocations {
  doctor: DoctorPin;
  places: DoctorPlace[];
  branches: DoctorBranch[];
}

export interface ClinicBranch extends GooglePlace {
  id: number;
  name: string | null;
  address: string | null;
  city: string | null;
  area: string | null;
  hotline: string | null;
  latitude: number | null;
  longitude: number | null;
  image_url: string | null;
  is_primary: boolean;
  doctors_count: number | null;
  has_pin: boolean;
}

@Injectable({ providedIn: 'root' })
export class MapPinsService {
  private api = inject(ApiService);

  doctorLocations(doctorId: number): Observable<DoctorLocations> {
    return this.api.get<DoctorLocations>(`/admin/doctors/${doctorId}/locations`);
  }

  /** The doctor's own clinic pin. Answers the whole locations object. */
  setDoctorPin(doctorId: number, pin: LatLng): Observable<DoctorLocations> {
    return this.api.patch<DoctorLocations>(`/admin/doctors/${doctorId}/pin`, pin);
  }

  /** One of the doctor's places. 404 for a place that is not theirs. */
  setPlacePin(doctorId: number, placeId: number, pin: LatLng): Observable<DoctorLocations> {
    return this.api.patch<DoctorLocations>(`/admin/doctors/${doctorId}/places/${placeId}/pin`, pin);
  }

  clinicBranches(clinicId: number): Observable<ClinicBranch[]> {
    return this.api.get<ClinicBranch[]>(`/admin/clinics/${clinicId}/branches`);
  }

  /**
   * Every doctor whose main branch this is takes the new location at once.
   * Answers the updated branch row.
   */
  setBranchPin(clinicId: number, branchId: number, pin: LatLng): Observable<ClinicBranch> {
    return this.api.patch<ClinicBranch>(`/admin/clinics/${clinicId}/branches/${branchId}/pin`, pin);
  }
}
