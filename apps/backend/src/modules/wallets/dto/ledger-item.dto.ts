import { ReferenceType } from '../../../common/enums/reference-type.enum';
import { LedgerEntryType } from '../../../generated/prisma';

export class LedgerItemDto {
  id!: string;
  entryType!: LedgerEntryType;
  balanceType!: string;
  amount!: string;
  beforeBalance!: string;
  afterBalance!: string;
  assetSymbol!: string;
  referenceType!: ReferenceType;
  referenceId!: string;
  operationId!: string;
  createdAt!: string;
}
