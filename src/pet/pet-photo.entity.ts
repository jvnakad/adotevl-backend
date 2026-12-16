import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn } from 'typeorm';
import { Pet } from './pet.entity';

@Entity('pet_photos')
export class PetPhoto {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  url: string;

  @Column({ name: 'storage_path' })
  storagePath: string;

  @ManyToOne(() => Pet, (pet) => pet.fotos, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'pet_id' })
  pet: Pet;

  @Column({ name: 'pet_id' })
  petId: string;

  /** Ponto de foco em % (0 = esquerda, 100 = direita). Fotos antigas: 50 (centro). */
  @Column({ name: 'focus_x', type: 'smallint', default: 50 })
  focusX: number;

  /** Ponto de foco em % (0 = topo, 100 = base). Fotos antigas: 50 (centro). */
  @Column({ name: 'focus_y', type: 'smallint', default: 50 })
  focusY: number;

  @Column({ name: 'created_by', nullable: true })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
