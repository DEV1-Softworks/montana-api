<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            // Both null until the match has a result.
            $table->unsignedTinyInteger('home_score')->nullable()->after('field_name');
            $table->unsignedTinyInteger('away_score')->nullable()->after('home_score');
            // The team that lost by not showing up, if one did.
            $table->foreignId('no_show_team_id')->nullable()->after('away_score')->constrained('teams')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropConstrainedForeignId('no_show_team_id');
            $table->dropColumn(['home_score', 'away_score']);
        });
    }
};
