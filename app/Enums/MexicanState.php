<?php

namespace App\Enums;

/**
 * A profile's state, by its INEGI code (clave de entidad federativa).
 */
enum MexicanState: int
{
    case Aguascalientes = 1;
    case BajaCalifornia = 2;
    case BajaCaliforniaSur = 3;
    case Campeche = 4;
    case Coahuila = 5;
    case Colima = 6;
    case Chiapas = 7;
    case Chihuahua = 8;
    case CiudadDeMexico = 9;
    case Durango = 10;
    case Guanajuato = 11;
    case Guerrero = 12;
    case Hidalgo = 13;
    case Jalisco = 14;
    case EstadoDeMexico = 15;
    case Michoacan = 16;
    case Morelos = 17;
    case Nayarit = 18;
    case NuevoLeon = 19;
    case Oaxaca = 20;
    case Puebla = 21;
    case Queretaro = 22;
    case QuintanaRoo = 23;
    case SanLuisPotosi = 24;
    case Sinaloa = 25;
    case Sonora = 26;
    case Tabasco = 27;
    case Tamaulipas = 28;
    case Tlaxcala = 29;
    case Veracruz = 30;
    case Yucatan = 31;
    case Zacatecas = 32;
}
