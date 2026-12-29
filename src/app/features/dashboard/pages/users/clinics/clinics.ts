import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { UserListBase } from '../user-list.base';
import { ProviderItem, UserResource } from '../../../../../core/services/users.service';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../../shared/directives/can-manage.directive';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { ClinicBranchesComponent } from './clinic-branches.component';
import { ProviderListingsComponent } from '../../../../../shared/provider-listings/provider-listings.component';

@Component({
  selector: 'app-clinics',
  standalone: true,
  imports: [CommonModule, CanManageDirective, TPipe, PaginationComponent, ClinicBranchesComponent, ProviderListingsComponent],
  templateUrl: './clinics.html',
  styleUrl: './clinics.css'
})
export class Clinics extends UserListBase<ProviderItem> {
  override resource: UserResource = 'clinics';
  constructor() { super(); this.init(); }

  /** The clinic whose branches (and their map pins) are open. */
  branchesOf = signal<ProviderItem | null>(null);

  openBranches(c: ProviderItem) {
    this.openActionMenuId = null;
    this.branchesOf.set(c);
  }
}
