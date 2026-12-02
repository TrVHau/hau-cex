import { IsEthereumAddress, IsNotEmpty, IsString } from 'class-validator';

export class CreateDepositIntentDto {
  @IsString()
  @IsNotEmpty()
  asset!: string;

  @IsString()
  @IsEthereumAddress({
    message: 'depositorAddress must be a valid Ethereum address',
  })
  depositorAddress!: string;
}
