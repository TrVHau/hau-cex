import { IsNotEmpty, IsString, Matches } from 'class-validator';
import { TOTP_CODE_REGEX } from '../../../common';

export class Verify2faDto {
  @IsString()
  @Matches(TOTP_CODE_REGEX, { message: 'TOTP code must be exactly 6 digits' })
  code!: string;
}

export class Disable2faDto {
  @IsString()
  @IsNotEmpty({ message: 'Password is required to disable 2FA' })
  password!: string;

  @IsString()
  @Matches(TOTP_CODE_REGEX, { message: 'TOTP code must be exactly 6 digits' })
  code!: string;
}
