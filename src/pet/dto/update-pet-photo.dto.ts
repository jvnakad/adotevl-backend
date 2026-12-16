import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

const FOCUS_MESSAGE = 'O enquadramento precisa ser um número inteiro de 0 a 100.';

/** Enquadramento de uma foto já salva (PATCH /pets/:id/photos/:photoId). */
export class UpdatePetPhotoDto {
  @ApiProperty({ minimum: 0, maximum: 100, example: 50, description: 'Ponto de foco na horizontal, em %: 0 = esquerda, 100 = direita' })
  @IsInt({ message: FOCUS_MESSAGE })
  @Min(0, { message: FOCUS_MESSAGE })
  @Max(100, { message: FOCUS_MESSAGE })
  focusX: number;

  @ApiProperty({ minimum: 0, maximum: 100, example: 30, description: 'Ponto de foco na vertical, em %: 0 = topo, 100 = base' })
  @IsInt({ message: FOCUS_MESSAGE })
  @Min(0, { message: FOCUS_MESSAGE })
  @Max(100, { message: FOCUS_MESSAGE })
  focusY: number;
}
