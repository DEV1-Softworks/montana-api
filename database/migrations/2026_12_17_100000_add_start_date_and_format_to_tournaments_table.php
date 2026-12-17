<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            // Null in tournaments created before these were asked for.
            $table->date('start_date')->nullable()->after('rules_url');
            $table->unsignedTinyInteger('format')->nullable()->after('start_date');
        });
    }

    public function down(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn(['start_date', 'format']);
        });
    }
};
