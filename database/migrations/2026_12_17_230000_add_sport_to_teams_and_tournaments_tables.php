<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // App\Enums\Sport: 1, soccer, for the ones made when it was the only one.
        Schema::table('teams', function (Blueprint $table) {
            $table->unsignedTinyInteger('sport')->default(1)->after('team_name');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->unsignedTinyInteger('sport')->default(1)->after('tournament_name');
        });
    }

    public function down(): void
    {
        Schema::table('teams', function (Blueprint $table) {
            $table->dropColumn('sport');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('sport');
        });
    }
};
