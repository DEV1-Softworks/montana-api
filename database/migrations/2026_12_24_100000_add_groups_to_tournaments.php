<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // One group is every team playing every other, as all did so far.
        Schema::table('tournaments', function (Blueprint $table) {
            $table->unsignedTinyInteger('group_count')->default(1)->after('format');
        });

        // The group a team was drawn into, or put in, from 1. Null until
        // then, and always in a tournament of one group.
        Schema::table('tournament_teams', function (Blueprint $table) {
            $table->unsignedTinyInteger('group_number')->nullable()->after('team_id');
        });

        // The group a match of the regular rounds is of, as its teams were
        // when the schedule was made. Null in a tournament of one group,
        // and in the playoffs.
        Schema::table('fixtures', function (Blueprint $table) {
            $table->unsignedTinyInteger('group_number')->nullable()->after('round');
        });
    }

    public function down(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropColumn('group_number');
        });

        Schema::table('tournament_teams', function (Blueprint $table) {
            $table->dropColumn('group_number');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('group_count');
        });
    }
};
