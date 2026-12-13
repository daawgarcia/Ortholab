<?php
/**
 * Plugin Name: EA Portal - endurecimento
 * Description: XML-RPC desligado, índice da API e feeds só para logados, sem versão do PHP nos cabeçalhos.
 */
if (!defined('ABSPATH')) exit;

// XML-RPC desligado de vez (inclusive pingback)
add_filter('xmlrpc_enabled', '__return_false');
add_filter('xmlrpc_methods', '__return_empty_array');
add_action('init', function () {
    if (defined('XMLRPC_REQUEST') && XMLRPC_REQUEST) { status_header(403); exit; }
}, 0);

// Índice da API (lista de rotas e plugins) só para logados; as rotas públicas de propósito seguem abertas
add_filter('rest_pre_dispatch', function ($res, $server, $req) {
    if ($res !== null || is_user_logged_in()) return $res;
    $rota = untrailingslashit($req->get_route());
    if ($rota === '' || $rota === '/' || preg_match('~^/[^/]+/v[0-9]+$~', $rota)) {
        return new WP_Error('rest_login', 'Entre no portal para acessar.', ['status' => 401]);
    }
    return $res;
}, 11, 3);

// Feeds (RSS) mostram títulos e trechos das publicações: só para logados
add_action('template_redirect', function () {
    if (is_feed() && !is_user_logged_in()) { status_header(403); exit; }
}, 1);
remove_action('wp_head', 'feed_links', 2);
remove_action('wp_head', 'feed_links_extra', 3);
remove_action('wp_head', 'rsd_link');
remove_action('wp_head', 'wlwmanifest_link');

// Não mostrar a versão do PHP
add_action('send_headers', function () {
    if (function_exists('header_remove')) header_remove('X-Powered-By');
}, 0);
