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
            // Which match of its playoff tie it is: 1, the first leg, or 2,
            // the second. 0 when the tie is one match, as the ones made so
            // far are, and in regular rounds.
            $table->unsignedTinyInteger('leg')->default(0)->after('bracket_position');
        });

        Schema::table('fixtures', function (Blueprint $table) {
            // A tie can be two matches now. Added before the old one goes,
            // as when the playoffs were.
            $table->unique(['tournament_id', 'stage', 'bracket_position', 'leg'], 'fixtures_leg_unique');
            $table->dropUnique('fixtures_bracket_unique');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            // How its playoffs are played, as chosen when they were made:
            // the matches in each tie before the final, the ones in the
            // final, and whether the losers of the semifinals play for
            // third place. The later stages are made from them.
            $table->unsignedTinyInteger('playoff_legs')->default(1)->after('format');
            $table->unsignedTinyInteger('playoff_final_legs')->default(1)->after('playoff_legs');
            $table->boolean('playoff_third_place')->default(false)->after('playoff_final_legs');
        });
    }

    public function down(): void
    {
        // Playoffs with two-legged ties or a match for third place can't
        // be told from the others without these columns: they go whole.
        DB::table('fixtures')
            ->where('stage', '>', 1)
            ->whereIn('tournament_id', DB::table('tournaments')
                ->where('playoff_legs', 2)
                ->orWhere('playoff_final_legs', 2)
                ->orWhere('playoff_third_place', true)
                ->select('id'))
            ->delete();

        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn(['playoff_legs', 'playoff_final_legs', 'playoff_third_place']);
        });

        Schema::table('fixtures', function (Blueprint $table) {
            $table->unique(['tournament_id', 'stage', 'bracket_position'], 'fixtures_bracket_unique');
            $table->dropUnique('fixtures_leg_unique');
        });

        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropColumn('leg');
        });
    }
};
