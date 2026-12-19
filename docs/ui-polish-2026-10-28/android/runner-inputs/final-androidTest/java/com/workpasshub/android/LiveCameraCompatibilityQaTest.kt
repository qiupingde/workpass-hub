package com.workpasshub.android

import android.Manifest
import android.content.pm.PackageManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Camera permission and emulator preview only. Never uploads an image or claims an identity/liveness match. */
@RunWith(AndroidJUnit4::class)
class LiveCameraCompatibilityQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun shot(label:String)=qa.screenshot("camera-${qa.arg("attempt")}-${qa.arg("phase")}-$label")
    private fun start(){
        assumeTrue(qa.args.getString("cameraQa")=="true")
        assertEquals("0.14.1",BuildConfig.VERSION_NAME)
        qa.idle();if(model.state.value.boot!=null)qa.logout();qa.login();qa.idle()
        assertTrue(model.state.value.face!!.capabilities.configured);assertTrue(model.state.value.face!!.capabilities.recognitionReady)
        compose.onNodeWithTag("home-list").performScrollToNode(hasText(qa.text(R.string.face_register)))
        qa.node(R.string.face_register).performClick();qa.idle();assertNotNull(model.state.value.faceSession);shot("session-open")
    }
    @Test fun realPermissionDenialKeepsCameraUnavailable(){
        assumeTrue(qa.args.getString("phase")=="deny");start()
        qa.node(R.string.allow_camera).performScrollTo().performClick()
        val automation=InstrumentationRegistry.getInstrumentation().uiAutomation
        var clicked=false
        repeat(40){if(!clicked){
            val root=automation.rootInActiveWindow
            val button=listOf("com.android.permissioncontroller","com.google.android.permissioncontroller","com.android.packageinstaller").firstNotNullOfOrNull{pkg->listOf("permission_deny_button","permission_deny_and_dont_ask_again_button").firstNotNullOfOrNull{id->root?.findAccessibilityNodeInfosByViewId("$pkg:id/$id")?.firstOrNull()}}
            if(button!=null){clicked=button.performAction(AccessibilityNodeInfo.ACTION_CLICK)}else Thread.sleep(100)
        }}
        assertTrue("A native permission denial was clicked",clicked)
        qa.node(R.string.camera_permission).assertExists();qa.node(R.string.capture).assertDoesNotExist();assertNull(model.state.value.photo);shot("permission-denied")
        compose.onNodeWithContentDescription(qa.text(R.string.back)).performClick();qa.idle();assertNull(model.state.value.faceSession);qa.logout()
    }
    @Test fun realCameraPreviewCaptureAndRetakeStayLocal(){
        assumeTrue(qa.args.getString("phase")=="preview");start()
        assertEquals(PackageManager.PERMISSION_GRANTED,compose.activity.checkSelfPermission(Manifest.permission.CAMERA))
        compose.waitUntil(40_000){compose.onAllNodes(hasText(qa.text(R.string.capture)) and isEnabled()).fetchSemanticsNodes().isNotEmpty()}
        qa.node(R.string.capture).performScrollTo().assertIsEnabled();shot("streaming-preview")
        qa.node(R.string.capture).performClick();compose.waitUntil(30_000){model.state.value.photo!=null}
        assertTrue(model.state.value.photo!!.size in 1..500_000);qa.node(R.string.submit_photo).performScrollTo().assertIsNotEnabled();shot("local-photo-consent-required")
        qa.node(R.string.retake).performClick();compose.waitUntil(20_000){model.state.value.photo==null};qa.node(R.string.capture).assertExists();shot("retake-cleared-photo")
        compose.onNodeWithContentDescription(qa.text(R.string.back)).performClick();qa.idle();assertNull(model.state.value.photo);assertNull(model.state.value.faceSession)
        assertTrue(compose.activity.cacheDir.listFiles().orEmpty().none{it.name.startsWith("face-capture-")});qa.logout()
    }
}
