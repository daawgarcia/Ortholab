<?php
/**
 * Plugin Name: EA Portal — dentista marca aulas como vistas
 * Description: Decidido em dez/2026: o dentista pode marcar as aulas (e o Curso do Credenciado inteiro) como vistas à mão e baixar o certificado na hora, sem precisar assistir até o fim. Substitui o tratamento do eap_feitas do plugin ea-portal-conteudo (mesma regra que já está no metricas.php do repositório).
 */
if (!defined('ABSPATH')) exit;
add_action('init', function () {
    if (!function_exists('eap_aulas_feitas')) return; // plugin do portal desligado
    remove_all_actions('wp_ajax_eap_feitas');
    add_action('wp_ajax_eap_feitas', function () {
        if (!check_ajax_referer('eap_feitas', '_n', false)) wp_die('', 403);
        $ids = array_filter(array_map('intval', explode(',', (string) ($_POST['ids'] ?? ''))));
        $ids = array_values(array_filter(array_unique($ids), fn($id) => get_post_type($id) === 'ea_aula'));
        $uid = get_current_user_id();
        $antes = (string) get_user_meta($uid, 'eap_curso_concluido_em', true);
        update_user_meta($uid, 'eap_aulas_feitas', array_slice($ids, 0, 2000));
        $agora = function_exists('eap_curso_concluido') ? eap_curso_concluido($uid) : '';
        wp_send_json_success(['n' => count($ids), 'curso' => (bool) $agora, 'novo' => $agora && !$antes]);
    });
}, 20);
