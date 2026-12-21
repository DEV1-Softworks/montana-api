<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            // What its public link ends in while it has one: whoever has
            // the link sees the tournament without an account. Null until
            // the league's responsible user shares it, as all are so far.
            $table->string('public_token', 32)->nullable()->unique()->after('playoff_third_place');
        });
    }

    public function down(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropUnique(['public_token']);
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('public_token');
        });
    }
};
