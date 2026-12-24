<?php

namespace App\Support;

use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;

/**
 * A team's matches as a calendar (iCalendar, RFC 5545) that a phone's
 * calendar subscribes to and reads again every so often, so a match that
 * moves, moves there too.
 *
 * Each match is an event that keeps its identity (UID) for good, which is
 * how a calendar tells a match that moved from a new one.
 */
final class TeamCalendar
{
    /** No line of a calendar is longer than this many bytes (RFC 5545, 3.1). */
    private const LINE_BYTES = 75;

    /** How often a calendar that listens is asked to read it again. Many read it less often. */
    private const REFRESH = 'PT1H';

    /**
     * The calendar's text, with the line endings calendars expect.
     */
    public static function of(Team $team): string
    {
        $lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Montana//Calendario de equipo//ES',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'NAME:'.self::text($team->team_name),
            'X-WR-CALNAME:'.self::text($team->team_name),
            'X-WR-CALDESC:'.self::text('Partidos de '.$team->team_name.' en Montana.'),
            'REFRESH-INTERVAL;VALUE=DURATION:'.self::REFRESH,
            'X-PUBLISHED-TTL:'.self::REFRESH,
        ];

        $fixtures = $team->schedule()->get();

        // A match's time is the one on the clock at its field, in its
        // league's time zone. A team may play in leagues of several.
        $timezones = League::query()
            ->whereKey($fixtures->pluck('tournament.league_id')->unique())
            ->get(['id', 'timezone'])
            ->mapWithKeys(fn (League $league): array => [$league->id => $league->timezone->value]);

        foreach ($fixtures as $fixture) {
            array_push($lines, ...self::event($fixture, $timezones[$fixture->tournament->league_id]));
        }

        $lines[] = 'END:VCALENDAR';

        return implode("\r\n", array_map(self::fold(...), $lines))."\r\n";
    }

    /**
     * A match as an event. With a time, it starts then at its field and
     * lasts what its sport's matches usually do; without one, it takes
     * the whole day.
     *
     * @return list<string>
     */
    private static function event(Fixture $fixture, string $timezone): array
    {
        $changed = self::utc($fixture->updated_at ?? now());
        $date = $fixture->match_date->toDateString();

        if (null === $fixture->match_time) {
            $day = CarbonImmutable::parse($date);
            $when = [
                'DTSTART;VALUE=DATE:'.$day->format('Ymd'),
                'DTEND;VALUE=DATE:'.$day->addDay()->format('Ymd'),
            ];
        } else {
            // The time on the clock at the field, told as the instant it
            // is, which every calendar shows right wherever its owner is.
            $start = CarbonImmutable::parse($date.' '.$fixture->match_time, $timezone);
            $when = [
                'DTSTART:'.self::utc($start),
                'DTEND:'.self::utc($start->addMinutes($fixture->tournament->sport->matchMinutes())),
            ];
        }

        // A postponed match keeps the day it had, which nobody should go
        // by: it stays there saying so, and takes up nobody's time. Nor
        // does a match that only has a day.
        $isFree = $fixture->isPostponed() || null === $fixture->match_time;

        return [
            'BEGIN:VEVENT',
            'UID:'.self::uid($fixture),
            'DTSTAMP:'.$changed,
            'LAST-MODIFIED:'.$changed,
            ...$when,
            'SUMMARY:'.self::text(self::summary($fixture)),
            ...(null === $fixture->field_name ? [] : ['LOCATION:'.self::text($fixture->field_name)]),
            'DESCRIPTION:'.self::text(implode("\n", self::description($fixture))),
            'TRANSP:'.($isFree ? 'TRANSPARENT' : 'OPAQUE'),
            'END:VEVENT',
        ];
    }

    /**
     * What a calendar lists the match as, the home team first, as the app
     * does: "Team Rex vs. Halcones", "Team Rex 2 – 1 Halcones" once it has
     * a result, with the penalties if it came to them, and
     * "Pospuesto: Team Rex vs. Halcones" while it waits for a new day.
     */
    private static function summary(Fixture $fixture): string
    {
        $home = $fixture->homeTeam->team_name;
        $away = $fixture->awayTeam->team_name;

        if (null === $fixture->home_score) {
            return ($fixture->isPostponed() ? 'Pospuesto: ' : '').$home.' vs. '.$away;
        }

        $score = null === $fixture->home_penalties
            ? $fixture->home_score.' – '.$fixture->away_score
            : $fixture->home_score.' ('.$fixture->home_penalties.') – ('.$fixture->away_penalties.') '.$fixture->away_score;

        return $home.' '.$score.' '.$away;
    }

    /**
     * Which match it is and of which tournament ("Semifinales, vuelta ·
     * Apertura 2027"), and what else there is to know about it.
     *
     * @return list<string>
     */
    private static function description(Fixture $fixture): array
    {
        $leg = match ($fixture->leg) {
            1 => ', ida',
            2 => ', vuelta',
            default => '',
        };

        $group = null === $fixture->group_number ? '' : ' · '.Tournament::groupName($fixture->group_number);
        $lines = [$fixture->stage->matchName($fixture->round).$leg.$group.' · '.$fixture->tournament->tournament_name];

        if (null === $fixture->home_score && $fixture->isPostponed()) {
            $lines[] = 'Este partido se pospuso y todavía no tiene nuevo día.';
        }

        if (null !== $fixture->no_show_team_id) {
            $missing = $fixture->no_show_team_id === $fixture->home_team_id ? $fixture->homeTeam : $fixture->awayTeam;
            $lines[] = $missing->team_name.' no se presentó.';
        }

        return $lines;
    }

    /**
     * What the match is known by in every calendar, for good. With the
     * site's name, so no other calendar's events share it.
     */
    private static function uid(Fixture $fixture): string
    {
        $host = parse_url((string) config('app.url'), PHP_URL_HOST);

        return 'partido-'.$fixture->id.'@'.(is_string($host) && '' !== $host ? $host : 'montana');
    }

    /** An instant the way calendars write it: "20270117T003000Z". */
    private static function utc(Carbon|CarbonImmutable $moment): string
    {
        return $moment->utc()->format('Ymd\THis\Z');
    }

    /**
     * Text as a calendar takes it: its commas, semicolons, backslashes and
     * line breaks escaped, and nothing else that could start a new line.
     */
    private static function text(string $value): string
    {
        $escaped = str_replace(['\\', ';', ',', "\r\n", "\n", "\r"], ['\\\\', '\;', '\,', '\n', '\n', '\n'], $value);

        return (string) preg_replace('/[\x00-\x1F\x7F]/u', ' ', $escaped);
    }

    /**
     * A line cut into pieces of at most LINE_BYTES, each after the first
     * starting with a space, without splitting a letter in two.
     */
    private static function fold(string $line): string
    {
        $pieces = [];
        $limit = self::LINE_BYTES;

        while (strlen($line) > $limit) {
            $piece = mb_strcut($line, 0, $limit, 'UTF-8');
            $pieces[] = $piece;
            $line = substr($line, strlen($piece));
            // The space that starts the next ones counts as one of theirs.
            $limit = self::LINE_BYTES - 1;
        }

        $pieces[] = $line;

        return implode("\r\n ", $pieces);
    }
}
