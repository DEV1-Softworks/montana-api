<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('leagues', function (Blueprint $table) {
            // The time zone its matches' times are in (see LeagueTimezone).
            // The leagues there are so far get the centre's, which is the
            // one their teams' calendars went by until now.
            $table->string('timezone', 64)->default('America/Mexico_City');
        });
    }

    public function down(): void
    {
        Schema::table('leagues', function (Blueprint $table) {
            $table->dropColumn('timezone');
        });
    }
};
