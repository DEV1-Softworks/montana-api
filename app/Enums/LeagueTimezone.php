<?php

namespace App\Enums;

/**
 * The time zone a league plays in, as the API stores and sends it: the
 * name the world's time zone database gives it. A match's time is the one
 * on the clock at its field, and this says which clock that is.
 *
 * Montana is only offered in Mexico for now, so these are Mexico's: its
 * four zones, and the two along the northern border that change their
 * clocks with the United States.
 */
enum LeagueTimezone: string
{
    /** Most of the country: Mexico City, Monterrey, Guadalajara. */
    case Central = 'America/Mexico_City';

    /** Quintana Roo. */
    case Southeast = 'America/Cancun';

    /** Baja California Sur, Nayarit, Sinaloa and Sonora. */
    case Pacific = 'America/Mazatlan';

    /** Baja California. */
    case Northwest = 'America/Tijuana';

    /** The border with Texas from Ojinaga to Matamoros: the centre's hour, with summer time. */
    case BorderCentral = 'America/Matamoros';

    /** Ciudad Juárez and its neighbours: an hour behind the centre, with summer time. */
    case BorderMountain = 'America/Ciudad_Juarez';

    /** The one a league has until it says otherwise: where most leagues are. */
    public const DEFAULT = self::Central;

    /** The day it is on its clock right now, "2027-01-16": a match's day is over when this one passes it. */
    public function today(): string
    {
        return now($this->value)->toDateString();
    }

    /**
     * The days it is right now across them all, each with the time zones
     * where it is that day: one day most of the time, and two in the hours
     * when the east is already in tomorrow.
     *
     * @return array<string, list<string>>
     */
    public static function days(): array
    {
        $days = [];

        foreach (self::cases() as $timezone) {
            $days[$timezone->today()][] = $timezone->value;
        }

        return $days;
    }
}
