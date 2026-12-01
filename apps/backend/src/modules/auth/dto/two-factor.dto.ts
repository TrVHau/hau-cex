import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class Verify2faDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be exactly 6 digits' })
  code!: string;
}

export class Disable2faDto {
  @IsString()
  @IsNotEmpty({ message: 'Password is required to disable 2FA' })
  password!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be exactly 6 digits' })
  code!: string;
}
