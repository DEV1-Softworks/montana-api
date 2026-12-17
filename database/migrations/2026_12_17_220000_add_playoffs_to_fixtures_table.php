<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            // App\Enums\Stage: 1, the regular rounds, for the ones made so far.
            $table->unsignedTinyInteger('stage')->default(1)->after('round');
            // The match's place in its playoff stage, from 1: the winners of
            // 1 and 2 play match 1 of the next one. Null in regular rounds.
            $table->unsignedTinyInteger('bracket_position')->nullable()->after('stage');
            // Only when a playoff match ended in a draw.
            $table->unsignedTinyInteger('home_penalties')->nullable()->after('away_score');
            $table->unsignedTinyInteger('away_penalties')->nullable()->after('home_penalties');
        });

        Schema::table('fixtures', function (Blueprint $table) {
            // Teams that met in the regular rounds can meet again in the
            // playoffs. Added before the old one goes: MySQL needs an index
            // on the tournament at all times.
            $table->unique(['tournament_id', 'stage', 'home_team_id', 'away_team_id'], 'fixtures_stage_teams_unique');
            $table->unique(['tournament_id', 'stage', 'bracket_position'], 'fixtures_bracket_unique');
            $table->dropUnique(['tournament_id', 'home_team_id', 'away_team_id']);
        });
    }

    public function down(): void
    {
        // They can't be told from regular matches without their stage.
        DB::table('fixtures')->where('stage', '>', 1)->delete();

        Schema::table('fixtures', function (Blueprint $table) {
            $table->unique(['tournament_id', 'home_team_id', 'away_team_id']);
            $table->dropUnique('fixtures_stage_teams_unique');
            $table->dropUnique('fixtures_bracket_unique');
        });

        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropColumn(['stage', 'bracket_position', 'home_penalties', 'away_penalties']);
        });
    }
};
