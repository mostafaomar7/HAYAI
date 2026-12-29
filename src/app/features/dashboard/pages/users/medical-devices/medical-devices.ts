import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { UserListBase } from '../user-list.base';
import { ProviderItem, UserResource } from '../../../../../core/services/users.service';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../../shared/directives/can-manage.directive';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { ProviderListingsComponent } from '../../../../../shared/provider-listings/provider-listings.component';

@Component({
  selector: 'app-medical-devices',
  standalone: true,
  imports: [CommonModule, CanManageDirective, TPipe, PaginationComponent, ProviderListingsComponent],
  templateUrl: './medical-devices.html',
  styleUrl: './medical-devices.css'
})
export class MedicalDevices extends UserListBase<ProviderItem> {
  override resource: UserResource = 'medical-devices';
  constructor() { super(); this.init(); }
}
