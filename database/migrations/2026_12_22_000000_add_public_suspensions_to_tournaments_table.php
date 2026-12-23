<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            // Whether its public link names the players who are suspended.
            // It does unless the league's responsible user says otherwise,
            // as it did in all of them so far.
            $table->boolean('public_suspensions')->default(true)->after('public_token');
        });
    }

    public function down(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('public_suspensions');
        });
    }
};
